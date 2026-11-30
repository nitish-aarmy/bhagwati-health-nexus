-- SQL tests for SEC-1 (secure patient account linking).
-- Run on a LOCAL PostgreSQL only:  bash supabase/tests/run-local.sh
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

CREATE SCHEMA IF NOT EXISTS tests;
GRANT USAGE ON SCHEMA tests TO anon, authenticated;

-- Runs _sql and asserts it fails with SQLSTATE _state.
CREATE OR REPLACE FUNCTION tests.expect_error(_sql TEXT, _state TEXT, _label TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE _sql;
  RAISE EXCEPTION 'FAIL %: expected error %, got success', _label, _state;
EXCEPTION
  WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAIL %' THEN RAISE; END IF;
    IF _state <> 'P0001' THEN RAISE EXCEPTION 'FAIL %: expected %, got P0001 %', _label, _state, SQLERRM; END IF;
    RETURN 'ok ' || _label;
  WHEN OTHERS THEN
    IF SQLSTATE <> _state THEN
      RAISE EXCEPTION 'FAIL %: expected %, got % (%)', _label, _state, SQLSTATE, SQLERRM;
    END IF;
    RETURN 'ok ' || _label;
END; $$;
GRANT EXECUTE ON FUNCTION tests.expect_error(TEXT, TEXT, TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION tests.ok(_cond BOOLEAN, _label TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
BEGIN
  IF _cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', _label; END IF;
  RETURN 'ok ' || _label;
END; $$;
GRANT EXECUTE ON FUNCTION tests.ok(BOOLEAN, TEXT) TO anon, authenticated;

-- ---------- fixtures ----------
-- Fixed ids keep the script readable.
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000a2', 'telecaller@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000a3', 'admin@bhagwati.test', now());
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'receptionist'),
  ('00000000-0000-0000-0000-0000000000a2', 'telecaller'),
  ('00000000-0000-0000-0000-0000000000a3', 'admin');

INSERT INTO public.patients (id, full_name, phone, created_at) VALUES
  ('00000000-0000-0000-0000-00000000b001', 'Victim Oldest', '98765 43210', now() - interval '3 days'),
  ('00000000-0000-0000-0000-00000000b002', 'Other Patient', '9123456780', now() - interval '2 days'),
  ('00000000-0000-0000-0000-00000000b003', 'Family A', '9000000001', now() - interval '1 day'),
  ('00000000-0000-0000-0000-00000000b004', 'Family B', '+91-9000000001', now());

-- ---------- 1. normaliser ----------
SELECT tests.ok(public.normalize_in_mobile('9876543210') = '9876543210', 'normalize plain');
SELECT tests.ok(public.normalize_in_mobile('+91 98765 43210') = '9876543210', 'normalize +91');
SELECT tests.ok(public.normalize_in_mobile('09876543210') = '9876543210', 'normalize leading 0');
SELECT tests.ok(public.normalize_in_mobile('abc') IS NULL, 'normalize digit-less -> null');
SELECT tests.ok(public.normalize_in_mobile('') IS NULL, 'normalize empty -> null');
SELECT tests.ok(public.normalize_in_mobile(NULL) IS NULL, 'normalize null -> null');
SELECT tests.ok(public.normalize_in_mobile('12345') IS NULL, 'normalize short -> null');
SELECT tests.ok(public.normalize_in_mobile('1234567890') IS NULL, 'normalize non-mobile prefix -> null');

-- ---------- 2. signup never links (the original bug) ----------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'm9876543210@patient.local', '{"full_name":"Attacker","mobile":"9876543210"}');
SELECT tests.ok((SELECT user_id IS NULL FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000b001'),
  'signup with victim mobile does NOT link victim record');
SELECT tests.ok((SELECT count(*) = 1 FROM public.patients WHERE user_id = '00000000-0000-0000-0000-0000000000c1'
  AND lead_source = 'Self-registered'), 'signup creates one fresh self-registered record');

INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c2', 'mx@patient.local', '{"full_name":"Attacker2","mobile":"abc"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'my@patient.local', '{"full_name":"Attacker3","mobile":""}'),
  ('00000000-0000-0000-0000-0000000000c4', 'mz@patient.local', '{"full_name":"Attacker4","mobile":"+()- "}');
SELECT tests.ok((SELECT count(*) = 0 FROM public.patients
  WHERE user_id IN ('00000000-0000-0000-0000-0000000000c2','00000000-0000-0000-0000-0000000000c3','00000000-0000-0000-0000-0000000000c4')),
  'digit-less / empty mobiles link nothing and create nothing');
SELECT tests.ok((SELECT count(*) = 0 FROM public.patients WHERE created_by IS NULL AND user_id IS NOT NULL),
  'no pre-existing hospital record got linked');

-- Unverified phone column (phone_confirmed_at NULL) must not help either.
INSERT INTO auth.users (id, phone, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c5', '919123456780', '{"full_name":"Unverified phone"}');
SELECT tests.ok((SELECT user_id IS NULL FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000b002'),
  'unverified auth phone does not link');

-- ---------- 3. RPC privileges ----------
BEGIN;
SET LOCAL ROLE anon;
SELECT tests.expect_error($$SELECT * FROM public.staff_find_patient_accounts('9876543210')$$, '42501', 'anon cannot search accounts');
SELECT tests.expect_error($$SELECT public.claim_my_patient_record(NULL)$$, '42501', 'anon cannot claim');
ROLLBACK;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', true);
SELECT tests.expect_error($$SELECT public._link_patient_to_user('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-0000000000c1','00000000-0000-0000-0000-0000000000c1','x')$$,
  '42501', 'client cannot call internal link helper');
SELECT tests.expect_error($$SELECT * FROM public.staff_find_patient_accounts('9876543210')$$, '42501', 'patient cannot search accounts');
SELECT tests.expect_error($$SELECT public.staff_link_patient_account('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-0000000000c1', true)$$,
  '42501', 'patient cannot staff-link');
SELECT tests.expect_error($$SELECT public.claim_my_patient_record(NULL)$$, '42501', 'claim without verified phone fails');
SELECT tests.expect_error($$INSERT INTO public.patients (user_id, full_name, phone) VALUES ('00000000-0000-0000-0000-0000000000c1','Second','9999999999')$$,
  '42501', 'patient cannot create a second own record');
ROLLBACK;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a2', true);
SELECT tests.expect_error($$SELECT * FROM public.staff_find_patient_accounts('9876543210')$$, '42501', 'telecaller cannot search accounts');
ROLLBACK;

-- ---------- 4. OTP-verified claim ----------
-- c6 signs up with a phone and Supabase Auth verifies it by SMS OTP.
INSERT INTO auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c6', 'm9123456780@patient.local', '919123456780', now(), '{"full_name":"Real Other","mobile":"9123456780"}');
-- Patient-created request on the placeholder must survive the merge.
INSERT INTO public.appointments (patient_id, scheduled_at)
SELECT id, now() + interval '1 day' FROM public.patients WHERE user_id = '00000000-0000-0000-0000-0000000000c6';

BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c6', true);
SELECT tests.ok(public.claim_my_patient_record(NULL) = '00000000-0000-0000-0000-00000000b002', 'verified phone claims its record');
COMMIT;
SELECT tests.ok((SELECT count(*) = 1 FROM public.patients WHERE user_id = '00000000-0000-0000-0000-0000000000c6'),
  'placeholder merged: exactly one record per login');
SELECT tests.ok((SELECT count(*) = 1 FROM public.appointments WHERE patient_id = '00000000-0000-0000-0000-00000000b002'),
  'placeholder appointment moved to the real record');

-- Two records share a family mobile: needs the UHID.
INSERT INTO auth.users (id, phone, phone_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c7', '919000000001', now(), '{"full_name":"Family B"}');
SELECT uhid AS family_b_uhid FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000b004' \gset
BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c7', true);
SELECT tests.expect_error($$SELECT public.claim_my_patient_record(NULL)$$, '21000', 'ambiguous family mobile needs UHID');
SELECT tests.expect_error($$SELECT public.claim_my_patient_record('BH-NOPE')$$, 'P0002', 'wrong UHID finds nothing');
SELECT tests.ok(public.claim_my_patient_record(:'family_b_uhid')
  = '00000000-0000-0000-0000-00000000b004', 'UHID picks the right family record');
COMMIT;

-- ---------- 5. Front-desk link (works with or without email confirmation) ----------
BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
SELECT tests.ok((SELECT count(*) = 1 FROM public.staff_find_patient_accounts('+91 98765 43210')
  WHERE user_id = '00000000-0000-0000-0000-0000000000c1' AND account_active = false), 'reception finds unconfirmed alias account');
SELECT tests.expect_error($$SELECT * FROM public.staff_find_patient_accounts('abc')$$, '22023', 'search rejects digit-less mobile');
SELECT tests.expect_error($$SELECT public.staff_link_patient_account('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-0000000000c1', false)$$,
  '22023', 'link requires the ID-checked flag');
SELECT tests.expect_error($$SELECT public.staff_link_patient_account('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-0000000000a2', true)$$,
  '42501', 'staff login cannot be linked to a patient');
SELECT tests.ok(public.staff_link_patient_account('00000000-0000-0000-0000-00000000b001','00000000-0000-0000-0000-0000000000c1', true)
  = '00000000-0000-0000-0000-00000000b001', 'reception links after ID check');
SELECT tests.expect_error($$SELECT public.staff_link_patient_account('00000000-0000-0000-0000-00000000b002','00000000-0000-0000-0000-0000000000c1', true)$$,
  '23505', 'record already linked to someone else is refused');
SELECT tests.expect_error($$SELECT public.staff_unlink_patient_account('00000000-0000-0000-0000-00000000b001')$$, '42501', 'reception cannot unlink');
COMMIT;

SELECT tests.ok((SELECT email_confirmed_at IS NOT NULL FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c1'),
  'staff link activates the mobile-alias login');
SELECT tests.ok((SELECT count(*) = 1 FROM public.patients WHERE user_id = '00000000-0000-0000-0000-0000000000c1'),
  'one record per login after staff link');
SELECT tests.ok((SELECT count(*) = 3 FROM public.audit_logs WHERE action = 'patient.account_linked'), 'every link is audited');

-- Real email logins are never auto-confirmed by staff linking.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c8', 'real.person@example.com', '{"full_name":"Email Patient"}');
INSERT INTO public.patients (id, full_name, phone) VALUES ('00000000-0000-0000-0000-00000000b005', 'Email Patient', '9811111111');
BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
SELECT FROM public.staff_link_patient_account('00000000-0000-0000-0000-00000000b005','00000000-0000-0000-0000-0000000000c8', true);
COMMIT;
SELECT tests.ok((SELECT email_confirmed_at IS NULL FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c8'),
  'real email login is not auto-confirmed');

-- Admin can undo a wrong link.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a3', true);
SELECT FROM public.staff_unlink_patient_account('00000000-0000-0000-0000-00000000b005');
COMMIT;
SELECT tests.ok((SELECT user_id IS NULL FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000b005'), 'admin unlink works');

-- ---------- 6. RLS outcome: attacker sees nothing of the victim before a verified link ----------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c9', 'm9811111111@patient.local', '{"full_name":"Attacker5","mobile":"9811111111"}');
BEGIN;
SET LOCAL ROLE authenticated;
SELECT FROM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c9', true);
SELECT tests.ok((SELECT count(*) = 0 FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000b005'),
  'attacker cannot read the victim record via RLS');
ROLLBACK;

SELECT 'ALL PATIENT-LINKING SQL TESTS PASSED' AS result;
