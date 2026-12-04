-- SQL tests for RX-1 (prescription templates + doctor favourites). LOCAL PostgreSQL only.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000008a1', 'rx-doc-a@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000008a2', 'rx-doc-b@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000008a3', 'rx-nurse@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000008a4', 'rx-reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000008a5', 'rx-patient@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000008a%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000008a1', 'doctor'),
  ('00000000-0000-0000-0000-0000000008a2', 'doctor'),
  ('00000000-0000-0000-0000-0000000008a3', 'nurse'),
  ('00000000-0000-0000-0000-0000000008a4', 'receptionist'),
  ('00000000-0000-0000-0000-0000000008a5', 'patient');

-- Seed
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE scope = 'system') = 15, '15 system Rx templates seeded');
SELECT tests.ok((SELECT medicines::text NOT ILIKE '%ibuprofen%' AND medicines::text NOT ILIKE '%diclofenac%'
  AND advice ILIKE '%DO NOT take NSAIDs%' FROM public.rx_templates WHERE id = 'b4000000-0000-4000-8000-000000000012'),
  'dengue template has no NSAID and warns against them');

-- Doctor A: reads system templates, saves a personal one (owner stamped by server).
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a1');
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE scope = 'system') = 15, 'doctor reads the 15 system templates');
INSERT INTO public.rx_templates (id, name, diagnosis, doctor_id, scope)
  VALUES ('00000000-0000-0000-0000-0000000008b1', 'My fever', 'Viral fever', '00000000-0000-0000-0000-0000000008a2', 'personal');
SELECT tests.ok((SELECT doctor_id = '00000000-0000-0000-0000-0000000008a1' FROM public.rx_templates
  WHERE id = '00000000-0000-0000-0000-0000000008b1'), 'personal template owner is the caller, not the supplied doctor_id');
SELECT tests.expect_error($$INSERT INTO public.rx_templates (name, scope, doctor_id) VALUES ('Fake system', 'system', NULL)$$,
  '42501', 'doctor cannot create system templates');
SELECT tests.expect_error($$INSERT INTO public.rx_templates (name) VALUES ('my FEVER')$$,
  '23505', 'duplicate personal template name (case-insensitive) rejected');
UPDATE public.rx_templates SET advice = 'Rest' WHERE id = '00000000-0000-0000-0000-0000000008b1';
SELECT tests.ok((SELECT advice = 'Rest' FROM public.rx_templates WHERE id = '00000000-0000-0000-0000-0000000008b1'), 'doctor edits own template');
UPDATE public.rx_templates SET diagnosis = 'changed' WHERE scope = 'system';
DELETE FROM public.rx_templates WHERE scope = 'system';
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE scope = 'system' AND diagnosis <> 'changed') = 15,
  'system templates are read-only (update/delete affect no rows)');
INSERT INTO public.rx_favourite_medicines (name, dose, frequency) VALUES ('Paracetamol', '650 mg', '1-1-1');
SELECT tests.expect_error($$INSERT INTO public.rx_favourite_medicines (name, dose) VALUES ('paracetamol', '650 MG')$$,
  '23505', 'same favourite medicine twice rejected');
COMMIT;

-- Doctor B: cannot see or change doctor A's personal template or favourites.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a2');
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE scope = 'personal') = 0, 'other doctor cannot read doctor A personal templates');
UPDATE public.rx_templates SET name = 'hijack' WHERE id = '00000000-0000-0000-0000-0000000008b1';
DELETE FROM public.rx_templates WHERE id = '00000000-0000-0000-0000-0000000008b1';
SELECT tests.ok((SELECT count(*) FROM public.rx_favourite_medicines) = 0, 'other doctor cannot read doctor A favourites');
RESET ROLE;
SELECT tests.ok((SELECT name = 'My fever' FROM public.rx_templates WHERE id = '00000000-0000-0000-0000-0000000008b1'), 'doctor A template unchanged by doctor B');
ROLLBACK;

-- Nurse: reads system templates, cannot save personal templates or favourites.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a3');
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE scope = 'system') = 15, 'nurse (clinical) reads system templates');
SELECT tests.expect_error($$INSERT INTO public.rx_templates (name) VALUES ('Nurse template')$$, '42501', 'nurse cannot save personal templates');
SELECT tests.expect_error($$INSERT INTO public.rx_favourite_medicines (name) VALUES ('Paracetamol')$$, '42501', 'nurse cannot star medicines');
ROLLBACK;

-- Front desk and patients: no template access.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a4');
SELECT tests.ok((SELECT count(*) FROM public.rx_templates) = 0, 'receptionist cannot read Rx templates');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a5');
SELECT tests.ok((SELECT count(*) FROM public.rx_templates) = 0, 'patient cannot read Rx templates');
ROLLBACK;

-- Doctor A deletes own template.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000008a1');
DELETE FROM public.rx_templates WHERE id = '00000000-0000-0000-0000-0000000008b1';
SELECT tests.ok((SELECT count(*) FROM public.rx_templates WHERE id = '00000000-0000-0000-0000-0000000008b1') = 0, 'doctor deletes own personal template');
ROLLBACK;

SELECT 'ALL RX TEMPLATE SQL TESTS PASSED' AS result;
