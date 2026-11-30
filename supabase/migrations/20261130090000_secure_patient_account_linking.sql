-- ============================================================================
-- SEC-1: secure patient account linking
-- ----------------------------------------------------------------------------
-- Bug fixed: handle_new_user() trusted raw_user_meta_data->>'mobile' (typed by
-- whoever calls signUp, never verified) and attached the new login to the
-- oldest patient whose phone matched. A mobile with no digits produced the
-- pattern LIKE '%', which matches every patient.
--
-- New rules:
--   1. Signup NEVER links to an existing patient. A valid 10-digit mobile only
--      creates a fresh, empty "Self-registered" record owned by the new user.
--      Empty / digit-less / malformed mobiles create nothing.
--   2. Hospital history is linked only through a verified path:
--      a. staff_link_patient_account(): front desk (admin roles or receptionist)
--         after checking the patient's ID in person. This also activates
--         mobile-alias logins (m<mobile>@patient.local) so the flow works
--         whether or not "Confirm email" is on in Supabase Auth.
--      b. claim_my_patient_record(): the patient, but only with a phone that
--         Supabase Auth has verified by SMS OTP (auth.users.phone_confirmed_at).
--   3. Every link/unlink is written to audit_logs.
-- ============================================================================

-- 1. Strict Indian mobile normaliser: returns 10 digits or NULL.
CREATE OR REPLACE FUNCTION public.normalize_in_mobile(_raw TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  d TEXT := regexp_replace(COALESCE(_raw, ''), '\D', '', 'g');
BEGIN
  IF length(d) = 12 AND left(d, 2) = '91' THEN d := right(d, 10);
  ELSIF length(d) = 11 AND left(d, 1) = '0' THEN d := right(d, 10);
  END IF;
  IF d ~ '^[6-9][0-9]{9}$' THEN RETURN d; END IF;
  RETURN NULL;
END; $$;

-- 2. Who may link accounts at the front desk.
CREATE OR REPLACE FUNCTION public.can_link_patient_accounts(_user_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_admin(_user_id) OR public.has_role(_user_id, 'receptionist');
$$;

-- 3. Signup trigger: profile + patient role + (optional) fresh empty record. No linking.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_full_name TEXT;
  v_mobile TEXT;
BEGIN
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), NEW.email, 'Patient');
  v_mobile := COALESCE(
    public.normalize_in_mobile(NEW.raw_user_meta_data->>'mobile'),
    public.normalize_in_mobile(NEW.phone)
  );

  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (NEW.id, v_full_name, v_mobile)
  ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        phone = COALESCE(EXCLUDED.phone, public.profiles.phone);

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'patient')
  ON CONFLICT (user_id, role) DO NOTHING;

  -- A self-registered patient gets their OWN empty record. Existing hospital
  -- records stay unlinked until a verified link (staff or OTP claim).
  IF v_mobile IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.patients WHERE user_id = NEW.id) THEN
    INSERT INTO public.patients (user_id, full_name, phone, city, lead_source, created_by)
    VALUES (NEW.id, v_full_name, v_mobile, 'Daltonganj', 'Self-registered', NEW.id);
  END IF;

  RETURN NEW;
END; $$;

-- 4. Internal: attach a hospital patient record to a patient login.
--    Not callable by clients (EXECUTE revoked below).
CREATE OR REPLACE FUNCTION public._link_patient_to_user(
  _patient_id UUID, _user_id UUID, _actor UUID, _method TEXT
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_patient public.patients%ROWTYPE;
  v_other public.patients%ROWTYPE;
  v_refs BIGINT;
BEGIN
  IF _patient_id IS NULL OR _user_id IS NULL THEN
    RAISE EXCEPTION 'patient and account are required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user_id) THEN
    RAISE EXCEPTION 'account not found' USING ERRCODE = 'P0002';
  END IF;
  IF public.is_staff(_user_id) THEN
    RAISE EXCEPTION 'staff accounts cannot be linked to a patient record' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_patient FROM public.patients WHERE id = _patient_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'patient record not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_patient.user_id IS NOT NULL THEN
    IF v_patient.user_id = _user_id THEN RETURN v_patient.id; END IF;
    RAISE EXCEPTION 'patient record % is already linked to another account', v_patient.uhid
      USING ERRCODE = '23505';
  END IF;

  -- The login may already own records. Only its own empty self-registration
  -- placeholder may be merged away; anything else needs a human decision.
  FOR v_other IN
    SELECT * FROM public.patients WHERE user_id = _user_id AND id <> _patient_id FOR UPDATE
  LOOP
    IF COALESCE(v_other.lead_source, '') <> 'Self-registered'
       OR v_other.created_by IS DISTINCT FROM _user_id THEN
      RAISE EXCEPTION 'account is already linked to patient record %', v_other.uhid
        USING ERRCODE = '23505';
    END IF;

    -- Patient-created requests move to the real record.
    UPDATE public.appointments SET patient_id = _patient_id WHERE patient_id = v_other.id;
    UPDATE public.ipd_admissions SET patient_id = _patient_id WHERE patient_id = v_other.id;

    SELECT
      (SELECT count(*) FROM public.lab_orders WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.invoices WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.payment_transactions WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.follow_ups WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.call_logs WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.pharmacy_dispenses WHERE patient_id = v_other.id)
    + (SELECT count(*) FROM public.referral_summaries WHERE patient_id = v_other.id)
    INTO v_refs;

    IF v_refs > 0 THEN
      RAISE EXCEPTION 'self-registered record % already has hospital activity; merge it manually first', v_other.uhid
        USING ERRCODE = '23503';
    END IF;

    DELETE FROM public.patients WHERE id = v_other.id;
  END LOOP;

  UPDATE public.patients SET user_id = _user_id, updated_at = now() WHERE id = _patient_id;

  INSERT INTO public.audit_logs (actor_id, action, entity, entity_id, metadata)
  VALUES (_actor, 'patient.account_linked', 'patients', _patient_id::text,
          jsonb_build_object('user_id', _user_id, 'method', _method, 'uhid', v_patient.uhid));

  RETURN _patient_id;
END; $$;

-- 5. Front desk: find patient logins for a mobile number (auth.users is not client-readable).
CREATE OR REPLACE FUNCTION public.staff_find_patient_accounts(p_mobile TEXT)
RETURNS TABLE (
  user_id UUID,
  full_name TEXT,
  login TEXT,
  created_at TIMESTAMPTZ,
  account_active BOOLEAN,
  phone_verified BOOLEAN,
  linked_uhids TEXT[]
) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mobile TEXT := public.normalize_in_mobile(p_mobile);
BEGIN
  IF NOT public.can_link_patient_accounts(auth.uid()) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF v_mobile IS NULL THEN
    RAISE EXCEPTION 'enter a valid 10-digit mobile number' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT u.id,
         COALESCE(pr.full_name, ''),
         COALESCE(u.email, u.phone),
         u.created_at,
         (u.email_confirmed_at IS NOT NULL OR u.phone_confirmed_at IS NOT NULL),
         (u.phone_confirmed_at IS NOT NULL AND public.normalize_in_mobile(u.phone) = v_mobile),
         COALESCE((SELECT array_agg(p.uhid ORDER BY p.created_at) FROM public.patients p WHERE p.user_id = u.id), '{}')
  FROM auth.users u
  LEFT JOIN public.profiles pr ON pr.id = u.id
  WHERE NOT public.is_staff(u.id)
    AND (lower(u.email) = 'm' || v_mobile || '@patient.local'
         OR public.normalize_in_mobile(u.phone) = v_mobile
         OR public.normalize_in_mobile(pr.phone) = v_mobile)
  ORDER BY u.created_at;
END; $$;

-- 6. Front desk: link after checking ID in person. Also activates alias logins.
CREATE OR REPLACE FUNCTION public.staff_link_patient_account(
  p_patient_id UUID, p_user_id UUID, p_identity_checked BOOLEAN
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor UUID := auth.uid();
  v_result UUID;
BEGIN
  IF NOT public.can_link_patient_accounts(v_actor) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_identity_checked IS NOT TRUE THEN
    RAISE EXCEPTION 'confirm that you checked the patient''s ID in person' USING ERRCODE = '22023';
  END IF;

  v_result := public._link_patient_to_user(p_patient_id, p_user_id, v_actor, 'staff_verified');

  -- Mobile-alias logins can never receive a confirmation email; staff
  -- verification is the activation. Real emails are left alone.
  -- If the hosting role may not write auth.users, keep the link and let the
  -- admin confirm the user in the dashboard instead of failing the link.
  BEGIN
    UPDATE auth.users
       SET email_confirmed_at = COALESCE(email_confirmed_at, now())
     WHERE id = p_user_id
       AND lower(email) LIKE 'm%@patient.local';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE WARNING 'linked, but could not activate login %; confirm it in Supabase Auth', p_user_id;
  END;

  RETURN v_result;
END; $$;

-- 7. Admin: undo a wrong link.
CREATE OR REPLACE FUNCTION public.staff_unlink_patient_account(p_patient_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old UUID;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  SELECT user_id INTO v_old FROM public.patients WHERE id = p_patient_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'patient record not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.patients SET user_id = NULL, updated_at = now() WHERE id = p_patient_id;
  INSERT INTO public.audit_logs (actor_id, action, entity, entity_id, metadata)
  VALUES (auth.uid(), 'patient.account_unlinked', 'patients', p_patient_id::text,
          jsonb_build_object('previous_user_id', v_old));
END; $$;

-- 8. Patient: claim own hospital record with an SMS-verified phone.
CREATE OR REPLACE FUNCTION public.claim_my_patient_record(p_uhid TEXT DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_phone TEXT;
  v_confirmed TIMESTAMPTZ;
  v_mobile TEXT;
  v_ids UUID[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT phone, phone_confirmed_at INTO v_phone, v_confirmed FROM auth.users WHERE id = v_uid;
  v_mobile := public.normalize_in_mobile(v_phone);
  IF v_confirmed IS NULL OR v_mobile IS NULL THEN
    RAISE EXCEPTION 'verify your mobile number by OTP first' USING ERRCODE = '42501';
  END IF;

  SELECT array_agg(id ORDER BY created_at) INTO v_ids
  FROM public.patients
  WHERE user_id IS NULL
    AND public.normalize_in_mobile(phone) = v_mobile
    AND (NULLIF(trim(p_uhid), '') IS NULL OR upper(uhid) = upper(trim(p_uhid)));

  IF v_ids IS NULL THEN
    RAISE EXCEPTION 'no unlinked hospital record found for your verified mobile' USING ERRCODE = 'P0002';
  END IF;
  IF array_length(v_ids, 1) > 1 THEN
    RAISE EXCEPTION 'several records use this mobile; enter the UHID printed on your hospital slip'
      USING ERRCODE = '21000';
  END IF;

  RETURN public._link_patient_to_user(v_ids[1], v_uid, v_uid, 'otp_verified_claim');
END; $$;

-- 9. Privileges: internal helper is not callable from the API.
REVOKE ALL ON FUNCTION public._link_patient_to_user(UUID, UUID, UUID, TEXT) FROM PUBLIC;
DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public._link_patient_to_user(UUID, UUID, UUID, TEXT) FROM anon, authenticated';
EXCEPTION WHEN undefined_object THEN NULL; END $$;

REVOKE ALL ON FUNCTION public.staff_find_patient_accounts(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.staff_link_patient_account(UUID, UUID, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.staff_unlink_patient_account(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_my_patient_record(TEXT) FROM PUBLIC;
DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public.staff_find_patient_accounts(TEXT) FROM anon';
  EXECUTE 'REVOKE ALL ON FUNCTION public.staff_link_patient_account(UUID, UUID, BOOLEAN) FROM anon';
  EXECUTE 'REVOKE ALL ON FUNCTION public.staff_unlink_patient_account(UUID) FROM anon';
  EXECUTE 'REVOKE ALL ON FUNCTION public.claim_my_patient_record(TEXT) FROM anon';
EXCEPTION WHEN undefined_object THEN NULL; END $$;

GRANT EXECUTE ON FUNCTION public.staff_find_patient_accounts(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_link_patient_account(UUID, UUID, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_unlink_patient_account(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_my_patient_record(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_in_mobile(TEXT) TO authenticated;

-- 10. A patient-only user may no longer move their own record onto another
--     user or forge links through UPDATE (user_id is fixed by the policies'
--     WITH CHECK already); also stop patients inserting extra records once
--     they own one, so the portal keeps exactly one record per login.
DROP POLICY IF EXISTS patients_self_register ON public.patients;
DROP POLICY IF EXISTS "patients_insert_own" ON public.patients;
DROP POLICY IF EXISTS patients_insert_own_once ON public.patients;
CREATE POLICY patients_insert_own_once ON public.patients
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.user_id = auth.uid())
  );
