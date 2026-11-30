-- SUPERSEDED by supabase/migrations/20261130090000_secure_patient_account_linking.sql (do not apply this draft).
-- DRAFT — review before applying (SEC-1). Not tested against a live database.
-- Problem: handle_new_user() trusts raw_user_meta_data->>'mobile' (set by the
-- client at signUp, unverified) and links the new auth user to an existing
-- patient with that phone. A mobile with no digits makes the LIKE pattern '%',
-- which matches the oldest patient.
-- Fix: create profile + 'patient' role as before, but only link/create a
-- patient record from a VERIFIED phone (auth.users.phone with phone_confirmed_at).
-- Linking for email/password signups must then happen after an OTP step
-- (e.g. an edge function that verifies the OTP and sets user_id).

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_full_name TEXT;
  v_digits TEXT;
  v_existing_patient_id UUID;
BEGIN
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), NEW.email, 'Patient');

  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (NEW.id, v_full_name, NEW.phone)
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'patient')
  ON CONFLICT (user_id, role) DO NOTHING;

  -- Only a phone verified by Supabase Auth may link to an existing record.
  IF NEW.phone IS NOT NULL AND NEW.phone_confirmed_at IS NOT NULL THEN
    v_digits := right(regexp_replace(NEW.phone, '\D', '', 'g'), 10);
    IF length(v_digits) = 10 THEN
      SELECT id INTO v_existing_patient_id
      FROM public.patients
      WHERE right(regexp_replace(phone, '\D', '', 'g'), 10) = v_digits
        AND user_id IS NULL
      ORDER BY created_at ASC
      LIMIT 1;

      IF v_existing_patient_id IS NOT NULL THEN
        UPDATE public.patients SET user_id = NEW.id, updated_at = now()
        WHERE id = v_existing_patient_id AND user_id IS NULL;
      ELSE
        INSERT INTO public.patients (user_id, full_name, phone, city, lead_source, created_by)
        VALUES (NEW.id, v_full_name, v_digits, 'Daltonganj', 'Self-registered', NEW.id);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END; $$;
