-- ============================================================================
-- DPDP-1: Digital Personal Data Protection Act, 2023 — basics.
--
-- *** NEEDS LEGAL REVIEW before go-live. *** This is an engineering starting
-- point, not legal advice: purposes, notice text, retention and the erasure
-- scope below must be confirmed by the hospital's counsel / DPO.
--
-- 1. patient_consents: one row per (patient, purpose) grant with the notice
--    version shown, when and through which channel it was captured, and when
--    it was withdrawn. Rows are evidence: never deleted, and the only allowed
--    change is a one-way withdrawal (withdrawn_at/by).
-- 2. data_subject_requests: export / erasure / correction requests filed by a
--    patient (portal) or by staff on their behalf, resolved by an admin.
-- 3. resolve_data_subject_request(): admin-only. Completing an ERASURE
--    withdraws every optional consent and clears optional non-clinical contact
--    fields. Clinical and billing records are KEPT: Indian medical-record and
--    tax retention rules override erasure (DPDP s.8(7) "unless retention is
--    necessary for compliance with any law") — legal review must confirm.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.patient_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('treatment', 'reminders', 'referral_sharing', 'marketing')),
  notice_version TEXT NOT NULL CHECK (length(btrim(notice_version)) > 0),
  channel TEXT NOT NULL CHECK (channel IN ('front_desk', 'portal')),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  captured_by UUID DEFAULT auth.uid(),
  withdrawn_at TIMESTAMPTZ,
  withdrawn_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- At most one active (not withdrawn) consent per patient and purpose.
CREATE UNIQUE INDEX IF NOT EXISTS patient_consents_active_key
  ON public.patient_consents (patient_id, purpose) WHERE withdrawn_at IS NULL;
CREATE INDEX IF NOT EXISTS patient_consents_patient_idx ON public.patient_consents (patient_id);

CREATE OR REPLACE FUNCTION public.patient_consents_guard()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('is_superuser', true) = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Consent records are evidence and cannot be deleted; withdraw instead'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.granted_at := now();
    NEW.withdrawn_at := NULL;
    NEW.withdrawn_by := NULL;
    NEW.captured_by := coalesce(auth.uid(), NEW.captured_by);
    RETURN NEW;
  END IF;
  -- Record merge (_link_patient_to_user): the row may move to the real
  -- patient record unchanged. The flag is set only inside that SECURITY
  -- DEFINER function; set_config is not reachable through the API.
  IF current_setting('bhn.patient_merge', true) = 'on'
     AND (to_jsonb(NEW) - 'patient_id') = (to_jsonb(OLD) - 'patient_id') THEN
    RETURN NEW;
  END IF;
  -- UPDATE: only a one-way withdrawal.
  IF OLD.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'Consent already withdrawn; record a new consent instead' USING ERRCODE = '42501';
  END IF;
  IF NEW.withdrawn_at IS NULL
     OR (to_jsonb(NEW) - 'withdrawn_at' - 'withdrawn_by') IS DISTINCT FROM (to_jsonb(OLD) - 'withdrawn_at' - 'withdrawn_by') THEN
    RAISE EXCEPTION 'Only withdrawal (withdrawn_at) can be changed on a consent record' USING ERRCODE = '42501';
  END IF;
  NEW.withdrawn_at := now();
  NEW.withdrawn_by := coalesce(auth.uid(), NEW.withdrawn_by);
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS patient_consents_guard ON public.patient_consents;
CREATE TRIGGER patient_consents_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.patient_consents
  FOR EACH ROW EXECUTE FUNCTION public.patient_consents_guard();

-- Is _patient_id the signed-in user's own patient record?
CREATE OR REPLACE FUNCTION public.is_own_patient(_patient_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.patients p WHERE p.id = _patient_id AND p.user_id = auth.uid());
$$;
REVOKE ALL ON FUNCTION public.is_own_patient(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_own_patient(UUID) TO authenticated, service_role;

ALTER TABLE public.patient_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.patient_consents FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.patient_consents TO authenticated;
REVOKE DELETE, TRUNCATE ON public.patient_consents FROM authenticated;
GRANT ALL ON public.patient_consents TO service_role;

DROP POLICY IF EXISTS patient_consents_select ON public.patient_consents;
CREATE POLICY patient_consents_select ON public.patient_consents FOR SELECT TO authenticated
  USING (public.has_module(auth.uid(), 'patients') OR public.is_own_patient(patient_id));
DROP POLICY IF EXISTS patient_consents_insert ON public.patient_consents;
CREATE POLICY patient_consents_insert ON public.patient_consents FOR INSERT TO authenticated
  WITH CHECK (
    (channel = 'front_desk' AND public.has_module(auth.uid(), 'patients'))
    OR (channel = 'portal' AND public.is_own_patient(patient_id))
  );
DROP POLICY IF EXISTS patient_consents_withdraw ON public.patient_consents;
CREATE POLICY patient_consents_withdraw ON public.patient_consents FOR UPDATE TO authenticated
  USING (public.has_module(auth.uid(), 'patients') OR public.is_own_patient(patient_id))
  WITH CHECK (public.has_module(auth.uid(), 'patients') OR public.is_own_patient(patient_id));

-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.data_subject_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('export', 'erasure', 'correction')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected')),
  details TEXT CHECK (details IS NULL OR length(details) <= 2000),
  requested_by UUID DEFAULT auth.uid(),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_by UUID,
  resolved_at TIMESTAMPTZ,
  resolution_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS data_subject_requests_one_pending
  ON public.data_subject_requests (patient_id, request_type) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS data_subject_requests_status_idx ON public.data_subject_requests (status, requested_at);

ALTER TABLE public.data_subject_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.data_subject_requests FROM anon;
GRANT SELECT, INSERT ON public.data_subject_requests TO authenticated;
REVOKE UPDATE, DELETE, TRUNCATE ON public.data_subject_requests FROM authenticated;
GRANT ALL ON public.data_subject_requests TO service_role;

DROP POLICY IF EXISTS dsr_select ON public.data_subject_requests;
CREATE POLICY dsr_select ON public.data_subject_requests FOR SELECT TO authenticated
  USING (public.has_module(auth.uid(), 'administration') OR public.is_own_patient(patient_id));
DROP POLICY IF EXISTS dsr_insert ON public.data_subject_requests;
CREATE POLICY dsr_insert ON public.data_subject_requests FOR INSERT TO authenticated
  WITH CHECK (
    status = 'pending' AND resolved_at IS NULL AND resolved_by IS NULL
    AND requested_by = auth.uid()
    AND (public.is_own_patient(patient_id) OR public.has_module(auth.uid(), 'patients'))
  );

-- Admin-only resolution (the table itself is not updatable through the API).
CREATE OR REPLACE FUNCTION public.resolve_data_subject_request(
  _request_id UUID, _status TEXT, _note TEXT
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  _req public.data_subject_requests%ROWTYPE;
  _withdrawn INT := 0;
BEGIN
  IF NOT public.has_module(auth.uid(), 'administration') THEN
    RAISE EXCEPTION 'Only an administrator can resolve data requests' USING ERRCODE = '42501';
  END IF;
  IF _status NOT IN ('completed', 'rejected') THEN
    RAISE EXCEPTION 'Status must be completed or rejected' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(_note), '') = '' THEN
    RAISE EXCEPTION 'A resolution note is required' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _req FROM public.data_subject_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
  END IF;
  IF _req.status <> 'pending' THEN
    RAISE EXCEPTION 'Request is already %', _req.status USING ERRCODE = '55000';
  END IF;

  IF _req.request_type = 'erasure' AND _status = 'completed' THEN
    UPDATE public.patient_consents SET withdrawn_at = now()
      WHERE patient_id = _req.patient_id AND withdrawn_at IS NULL AND purpose <> 'treatment';
    GET DIAGNOSTICS _withdrawn = ROW_COUNT;
    -- Optional, non-clinical contact/marketing fields only.
    UPDATE public.patients
      SET email = NULL, alt_phone = NULL, address = NULL, emergency_contact = NULL, lead_source = NULL
      WHERE id = _req.patient_id;
  END IF;

  UPDATE public.data_subject_requests
    SET status = _status, resolution_note = btrim(_note), resolved_by = auth.uid(),
        resolved_at = now(), updated_at = now()
    WHERE id = _request_id;

  RETURN jsonb_build_object('id', _request_id, 'status', _status, 'consents_withdrawn', _withdrawn);
END; $$;
REVOKE ALL ON FUNCTION public.resolve_data_subject_request(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_data_subject_request(UUID, TEXT, TEXT) TO authenticated;

-- ---------------------------------------------------------------------------
-- SEC-1 record merge must carry consent evidence and open requests over to the
-- real hospital record instead of cascading them away with the placeholder.
-- Same body as 20261130090000 plus the DPDP block marked below.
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

    -- DPDP-1 (begin): keep consent evidence and requests.
    -- A purpose already active on the real record: withdraw the duplicate first.
    UPDATE public.patient_consents c SET withdrawn_at = now()
      WHERE c.patient_id = v_other.id AND c.withdrawn_at IS NULL
        AND EXISTS (SELECT 1 FROM public.patient_consents t
                    WHERE t.patient_id = _patient_id AND t.purpose = c.purpose AND t.withdrawn_at IS NULL);
    UPDATE public.data_subject_requests r
      SET status = 'rejected', resolution_note = 'Duplicate after record merge', resolved_at = now(),
          resolved_by = _actor, updated_at = now()
      WHERE r.patient_id = v_other.id AND r.status = 'pending'
        AND EXISTS (SELECT 1 FROM public.data_subject_requests t
                    WHERE t.patient_id = _patient_id AND t.request_type = r.request_type AND t.status = 'pending');
    PERFORM set_config('bhn.patient_merge', 'on', true);
    UPDATE public.patient_consents SET patient_id = _patient_id WHERE patient_id = v_other.id;
    PERFORM set_config('bhn.patient_merge', 'off', true);
    UPDATE public.data_subject_requests SET patient_id = _patient_id WHERE patient_id = v_other.id;
    -- DPDP-1 (end)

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
REVOKE ALL ON FUNCTION public._link_patient_to_user(UUID, UUID, UUID, TEXT) FROM PUBLIC;
DO $$ BEGIN
  EXECUTE 'REVOKE ALL ON FUNCTION public._link_patient_to_user(UUID, UUID, UUID, TEXT) FROM anon, authenticated';
EXCEPTION WHEN undefined_object THEN NULL; END $$;

-- Server-side audit trail (DATA-3) for both tables.
DO $$
DECLARE _t TEXT;
BEGIN
  IF to_regprocedure('public.audit_row_change()') IS NOT NULL THEN
    FOREACH _t IN ARRAY ARRAY['patient_consents', 'data_subject_requests'] LOOP
      EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', _t || '_audit', _t);
      EXECUTE format('CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I '
                     'FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', _t || '_audit', _t);
    END LOOP;
  END IF;
END $$;
