-- SQL tests for DATA-3 (server-side audit triggers). LOCAL PostgreSQL only.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000006a1', 'aud-reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000006a2', 'aud-billing@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000006a3', 'aud-admin@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000006a%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000006a1', 'receptionist'),
  ('00000000-0000-0000-0000-0000000006a2', 'billing'),
  ('00000000-0000-0000-0000-0000000006a3', 'admin');

-- Clinical: patient create/update by reception is logged without PHI.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000006a1');
INSERT INTO public.patients (id, full_name, phone, allergies)
  VALUES ('00000000-0000-0000-0000-0000000006b1', 'Audit Secret Name', '9800006601', 'penicillin');
UPDATE public.patients SET allergies = 'penicillin, sulfa' WHERE id = '00000000-0000-0000-0000-0000000006b1';
UPDATE public.patients SET allergies = 'penicillin, sulfa' WHERE id = '00000000-0000-0000-0000-0000000006b1';
RESET ROLE;
SELECT tests.ok((SELECT array_agg(action ORDER BY id) FROM public.audit_logs WHERE entity = 'patients' AND entity_id = '00000000-0000-0000-0000-0000000006b1')
  = ARRAY['patients.insert', 'patients.update'], 'patient insert + real update logged, no-op update skipped');
SELECT tests.ok((SELECT bool_and(actor_id = '00000000-0000-0000-0000-0000000006a1') FROM public.audit_logs WHERE entity_id = '00000000-0000-0000-0000-0000000006b1'), 'actor is the signed-in user');
SELECT tests.ok((SELECT metadata -> 'changed' FROM public.audit_logs WHERE entity_id = '00000000-0000-0000-0000-0000000006b1' AND action = 'patients.update') = '["allergies"]'::jsonb, 'update lists changed column names');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE metadata::text ~* 'Audit Secret Name|9800006601|penicillin'), 'no names, phones or clinical text copied into the log');
ROLLBACK;

-- Billing: invoice + payment changes log the amounts (old/new).
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000006a2');
INSERT INTO public.patients (id, full_name, phone) VALUES ('00000000-0000-0000-0000-0000000006b2', 'Bill Pt', '9800006602');
INSERT INTO public.invoices (id, patient_id, total) VALUES ('00000000-0000-0000-0000-0000000006c1', '00000000-0000-0000-0000-0000000006b2', 500);
UPDATE public.invoices SET paid_amount = 500, status = 'paid' WHERE id = '00000000-0000-0000-0000-0000000006c1';
INSERT INTO public.payment_transactions (patient_id, invoice_id, amount) VALUES ('00000000-0000-0000-0000-0000000006b2', '00000000-0000-0000-0000-0000000006c1', 500);
RESET ROLE;
SELECT tests.ok((SELECT metadata #>> '{values,total}' FROM public.audit_logs WHERE action = 'invoices.insert' AND entity_id = '00000000-0000-0000-0000-0000000006c1')::numeric = 500, 'invoice insert logs total');
SELECT tests.ok((SELECT metadata #> '{values,status}' FROM public.audit_logs WHERE action = 'invoices.update' AND entity_id = '00000000-0000-0000-0000-0000000006c1') = '{"old":"unpaid","new":"paid"}'::jsonb, 'invoice status change logs old/new');
SELECT tests.ok(EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'payment_transactions.insert' AND actor_id = '00000000-0000-0000-0000-0000000006a2'), 'payment logged');
ROLLBACK;

-- Access: role grants and deletes are logged; IPD status changes too.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000006a3');
INSERT INTO public.user_roles (user_id, role) VALUES ('00000000-0000-0000-0000-0000000006a1', 'nurse');
DELETE FROM public.user_roles WHERE user_id = '00000000-0000-0000-0000-0000000006a1' AND role = 'nurse';
INSERT INTO public.patients (id, full_name, phone) VALUES ('00000000-0000-0000-0000-0000000006b3', 'Ipd Pt', '9800006603');
INSERT INTO public.ipd_admissions (id, patient_id, admission_status, ward, bed_number)
  VALUES ('00000000-0000-0000-0000-0000000006d1', '00000000-0000-0000-0000-0000000006b3', 'admitted', 'ICU', 'AUD-1');
UPDATE public.ipd_admissions SET admission_status = 'discharged', discharged_at = now() WHERE id = '00000000-0000-0000-0000-0000000006d1';
RESET ROLE;
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE entity = 'user_roles' AND metadata #>> '{values,role}' = 'nurse' AND actor_id = '00000000-0000-0000-0000-0000000006a3') = 2, 'role grant and removal logged');
SELECT tests.ok((SELECT metadata #> '{values,admission_status}' FROM public.audit_logs WHERE action = 'ipd_admissions.update' AND entity_id = '00000000-0000-0000-0000-0000000006d1') = '{"old":"admitted","new":"discharged"}'::jsonb, 'IPD discharge logged with old/new status');
ROLLBACK;

-- A failed change leaves no audit row (same transaction).
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000006a1');
SELECT tests.expect_error($$INSERT INTO public.appointments (patient_id) VALUES ('00000000-0000-0000-0000-0000000006ff')$$, '23503', 'bad appointment rejected');
RESET ROLE;
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'appointments.insert' AND actor_id = '00000000-0000-0000-0000-0000000006a1'), 'no audit row for a rejected change');
ROLLBACK;

-- Append-only: nobody but a superuser maintenance session can edit or delete.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000006a3');
SELECT tests.expect_error($$UPDATE public.audit_logs SET action = 'x'$$, '42501', 'admin cannot rewrite audit');
SELECT tests.expect_error($$DELETE FROM public.audit_logs$$, '42501', 'admin cannot delete audit');
ROLLBACK;
BEGIN; SET LOCAL ROLE service_role;
SELECT tests.expect_error($$DELETE FROM public.audit_logs$$, '42501', 'service_role cannot delete audit');
ROLLBACK;

SELECT 'ALL AUDIT-TRIGGER SQL TESTS PASSED';
