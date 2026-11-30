-- SQL tests for DPDP-1 (consent + data-subject requests). LOCAL PostgreSQL only.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000007a1', 'dp-patient@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000007a2', 'dp-other@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000007a3', 'dp-reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000007a4', 'dp-admin@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000007a%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000007a1', 'patient'),
  ('00000000-0000-0000-0000-0000000007a2', 'patient'),
  ('00000000-0000-0000-0000-0000000007a3', 'receptionist'),
  ('00000000-0000-0000-0000-0000000007a4', 'admin');
INSERT INTO public.patients (id, user_id, full_name, phone, email, address, emergency_contact, allergies) VALUES
  ('00000000-0000-0000-0000-0000000007b1', '00000000-0000-0000-0000-0000000007a1', 'Dp Patient', '9800007701', 'dp@example.test', 'Ward 4, Daltonganj', 'Spouse 98', 'penicillin'),
  ('00000000-0000-0000-0000-0000000007b2', '00000000-0000-0000-0000-0000000007a2', 'Dp Other', '9800007702', NULL, NULL, NULL, NULL);
INSERT INTO public.invoices (id, patient_id, total) VALUES ('00000000-0000-0000-0000-0000000007c1', '00000000-0000-0000-0000-0000000007b1', 900);

-- Front desk captures consent; server stamps time and captor.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel, granted_at, captured_by)
  VALUES ('00000000-0000-0000-0000-0000000007b1', 'treatment', 'v-test', 'front_desk', '2000-01-01', '00000000-0000-0000-0000-0000000007a2');
SELECT tests.ok((SELECT granted_at > now() - interval '1 minute' AND captured_by = '00000000-0000-0000-0000-0000000007a3'
  FROM public.patient_consents WHERE patient_id = '00000000-0000-0000-0000-0000000007b1'), 'granted_at/captured_by set by the server, not the client');
SELECT tests.expect_error($$INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES ('00000000-0000-0000-0000-0000000007b1', 'treatment', 'v-test', 'front_desk')$$, '23505', 'second active consent for same purpose rejected');
SELECT tests.expect_error($$INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES ('00000000-0000-0000-0000-0000000007b1', 'selling_data', 'v-test', 'front_desk')$$, '23514', 'unknown purpose rejected');
ROLLBACK;

-- Patient: grant + withdraw own consent through the portal; cannot touch others.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000007a1');
INSERT INTO public.patient_consents (id, patient_id, purpose, notice_version, channel)
  VALUES ('00000000-0000-0000-0000-0000000007d1', '00000000-0000-0000-0000-0000000007b1', 'reminders', 'v-test', 'portal');
SELECT tests.expect_error($$INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES ('00000000-0000-0000-0000-0000000007b2', 'reminders', 'v-test', 'portal')$$, '42501', 'patient cannot record consent for someone else');
SELECT tests.expect_error($$INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES ('00000000-0000-0000-0000-0000000007b1', 'marketing', 'v-test', 'front_desk')$$, '42501', 'patient cannot pose as front desk');
SELECT tests.expect_error($$UPDATE public.patient_consents SET purpose = 'marketing' WHERE id = '00000000-0000-0000-0000-0000000007d1'$$, '42501', 'consent purpose cannot be rewritten');
UPDATE public.patient_consents SET withdrawn_at = '1999-01-01' WHERE id = '00000000-0000-0000-0000-0000000007d1';
SELECT tests.ok((SELECT withdrawn_at > now() - interval '1 minute' AND withdrawn_by = '00000000-0000-0000-0000-0000000007a1'
  FROM public.patient_consents WHERE id = '00000000-0000-0000-0000-0000000007d1'), 'withdrawal stamped with server time and actor');
SELECT tests.expect_error($$UPDATE public.patient_consents SET withdrawn_at = NULL WHERE id = '00000000-0000-0000-0000-0000000007d1'$$, '42501', 'withdrawal cannot be undone');
SELECT tests.expect_error($$DELETE FROM public.patient_consents WHERE id = '00000000-0000-0000-0000-0000000007d1'$$, '42501', 'consent evidence cannot be deleted');
INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel)
  VALUES ('00000000-0000-0000-0000-0000000007b1', 'reminders', 'v-test', 'portal');
SELECT tests.ok((SELECT count(*) FROM public.patient_consents WHERE patient_id = '00000000-0000-0000-0000-0000000007b1' AND purpose = 'reminders') = 2, 're-consent after withdrawal keeps history');
RESET ROLE;
SELECT tests.ok(EXISTS (SELECT 1 FROM public.audit_logs WHERE entity = 'patient_consents' AND action = 'patient_consents.update'
  AND metadata -> 'changed' ? 'withdrawn_at'), 'withdrawal is in the server audit trail');
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a2');
SELECT tests.ok((SELECT count(*) FROM public.patient_consents WHERE patient_id = '00000000-0000-0000-0000-0000000007b1') = 0, 'other patient cannot read my consents');
ROLLBACK;

-- Data-subject requests: patient files; only admin resolves; erasure keeps clinical/billing.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES
  ('00000000-0000-0000-0000-0000000007b1', 'treatment', 'v-test', 'front_desk'),
  ('00000000-0000-0000-0000-0000000007b1', 'marketing', 'v-test', 'front_desk');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a1');
INSERT INTO public.data_subject_requests (id, patient_id, request_type, details)
  VALUES ('00000000-0000-0000-0000-0000000007e1', '00000000-0000-0000-0000-0000000007b1', 'erasure', 'Please delete my contact details');
SELECT tests.expect_error($$INSERT INTO public.data_subject_requests (patient_id, request_type) VALUES ('00000000-0000-0000-0000-0000000007b1', 'erasure')$$, '23505', 'one pending request per type');
SELECT tests.expect_error($$INSERT INTO public.data_subject_requests (patient_id, request_type) VALUES ('00000000-0000-0000-0000-0000000007b2', 'export')$$, '42501', 'cannot file for another patient');
SELECT tests.expect_error($$INSERT INTO public.data_subject_requests (patient_id, request_type, status) VALUES ('00000000-0000-0000-0000-0000000007b1', 'export', 'completed')$$, '42501', 'cannot file a pre-completed request');
SELECT tests.expect_error($$UPDATE public.data_subject_requests SET status = 'completed' WHERE id = '00000000-0000-0000-0000-0000000007e1'$$, '42501', 'patient cannot resolve own request');
SELECT tests.expect_error($$SELECT public.resolve_data_subject_request('00000000-0000-0000-0000-0000000007e1', 'completed', 'x')$$, '42501', 'patient cannot call resolve');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
SELECT tests.expect_error($$SELECT public.resolve_data_subject_request('00000000-0000-0000-0000-0000000007e1', 'completed', 'x')$$, '42501', 'receptionist cannot resolve');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a4');
SELECT tests.expect_error($$SELECT public.resolve_data_subject_request('00000000-0000-0000-0000-0000000007e1', 'completed', '  ')$$, '22023', 'resolution note required');
SELECT tests.ok((public.resolve_data_subject_request('00000000-0000-0000-0000-0000000007e1', 'completed', 'Contact data cleared; records kept per retention law') ->> 'consents_withdrawn')::int = 1, 'erasure withdraws optional consents only');
SELECT tests.expect_error($$SELECT public.resolve_data_subject_request('00000000-0000-0000-0000-0000000007e1', 'rejected', 'again')$$, '55000', 'cannot resolve twice');
RESET ROLE;
SELECT tests.ok((SELECT email IS NULL AND address IS NULL AND emergency_contact IS NULL AND full_name = 'Dp Patient' AND phone = '9800007701' AND allergies = 'penicillin'
  FROM public.patients WHERE id = '00000000-0000-0000-0000-0000000007b1'), 'erasure clears optional contact fields, keeps identity + clinical data');
SELECT tests.ok(EXISTS (SELECT 1 FROM public.invoices WHERE id = '00000000-0000-0000-0000-0000000007c1'), 'billing records retained');
SELECT tests.ok((SELECT withdrawn_at IS NULL FROM public.patient_consents WHERE patient_id = '00000000-0000-0000-0000-0000000007b1' AND purpose = 'treatment'), 'treatment consent untouched');
SELECT tests.ok((SELECT status = 'completed' AND resolved_by = '00000000-0000-0000-0000-0000000007a4' AND resolved_at IS NOT NULL
  FROM public.data_subject_requests WHERE id = '00000000-0000-0000-0000-0000000007e1'), 'request closed with resolver + time');
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a2');
SELECT tests.ok((SELECT count(*) FROM public.data_subject_requests) = 0, 'other patient sees no requests');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
SELECT tests.ok((SELECT count(*) FROM public.data_subject_requests) = 0, 'non-admin staff cannot list requests');
ROLLBACK;

-- SEC-1 merge carries consents + requests from the self-registered placeholder.
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ('00000000-0000-0000-0000-0000000007a5', 'dp-merge@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id = '00000000-0000-0000-0000-0000000007a5';
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-0000-0000-0000000007a5', 'patient');
BEGIN;
INSERT INTO public.patients (id, full_name, phone) VALUES ('00000000-0000-0000-0000-0000000007b3', 'Merge Real', '9800007703');
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES ('00000000-0000-0000-0000-0000000007b3', 'treatment', 'v-desk', 'front_desk');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a5');
INSERT INTO public.patients (id, user_id, full_name, phone, lead_source, created_by)
  VALUES ('00000000-0000-0000-0000-0000000007b4', '00000000-0000-0000-0000-0000000007a5', 'Merge Self', '9800007703', 'Self-registered', '00000000-0000-0000-0000-0000000007a5');
INSERT INTO public.patient_consents (patient_id, purpose, notice_version, channel) VALUES
  ('00000000-0000-0000-0000-0000000007b4', 'treatment', 'v-portal', 'portal'),
  ('00000000-0000-0000-0000-0000000007b4', 'reminders', 'v-portal', 'portal');
INSERT INTO public.data_subject_requests (patient_id, request_type) VALUES ('00000000-0000-0000-0000-0000000007b4', 'export');
RESET ROLE;
SELECT tests.as_user('00000000-0000-0000-0000-0000000007a3');
SELECT public.staff_link_patient_account('00000000-0000-0000-0000-0000000007b3', '00000000-0000-0000-0000-0000000007a5', true);
RESET ROLE;
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.patients WHERE id = '00000000-0000-0000-0000-0000000007b4'), 'placeholder merged away');
SELECT tests.ok((SELECT count(*) FROM public.patient_consents WHERE patient_id = '00000000-0000-0000-0000-0000000007b3') = 3, 'all consent evidence moved to the real record');
SELECT tests.ok((SELECT array_agg(purpose || ':' || notice_version ORDER BY purpose) FROM public.patient_consents
  WHERE patient_id = '00000000-0000-0000-0000-0000000007b3' AND withdrawn_at IS NULL) = ARRAY['reminders:v-portal', 'treatment:v-desk'], 'duplicate purpose withdrawn, front-desk consent kept active');
SELECT tests.ok((SELECT count(*) FROM public.data_subject_requests WHERE patient_id = '00000000-0000-0000-0000-0000000007b3' AND status = 'pending') = 1, 'pending request moved');
SELECT tests.expect_error($$UPDATE public.patient_consents SET patient_id = '00000000-0000-0000-0000-0000000007b1' WHERE patient_id = '00000000-0000-0000-0000-0000000007b3'$$, '42501', 'outside a merge consents cannot be re-pointed');
ROLLBACK;

SELECT 'ALL DPDP SQL TESTS PASSED';
