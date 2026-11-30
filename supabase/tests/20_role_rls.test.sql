-- SQL tests for SEC-5 (role-based RLS). LOCAL PostgreSQL only: bash supabase/tests/run-local.sh
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

-- ---------- fixtures (ids e0xx = staff, d0xx = rows) ----------
INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'rls-admin@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e2', 'rls-telecaller@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e3', 'rls-labtech@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e4', 'rls-pharmacist@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e5', 'rls-billing@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e6', 'rls-nurse@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e7', 'rls-doctor@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e8', 'rls-reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000e9', 'rls-marketing@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000ea', 'rls-accountant@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000eb', 'rls-norole@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000000e%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'admin'),
  ('00000000-0000-0000-0000-0000000000e2', 'telecaller'),
  ('00000000-0000-0000-0000-0000000000e3', 'lab_technician'),
  ('00000000-0000-0000-0000-0000000000e4', 'pharmacist'),
  ('00000000-0000-0000-0000-0000000000e5', 'billing'),
  ('00000000-0000-0000-0000-0000000000e6', 'nurse'),
  ('00000000-0000-0000-0000-0000000000e7', 'doctor'),
  ('00000000-0000-0000-0000-0000000000e8', 'receptionist'),
  ('00000000-0000-0000-0000-0000000000e9', 'marketing'),
  ('00000000-0000-0000-0000-0000000000ea', 'accountant');

INSERT INTO public.patients (id, full_name, phone) VALUES
  ('00000000-0000-0000-0000-00000000d001', 'RLS Patient', '9811111111');
INSERT INTO public.enquiries (full_name, phone) VALUES ('RLS Enquiry', '9822222222');
INSERT INTO public.appointments (patient_id) VALUES ('00000000-0000-0000-0000-00000000d001');
INSERT INTO public.lab_orders (patient_id, test_name, result_summary)
  VALUES ('00000000-0000-0000-0000-00000000d001', 'HbA1c', 'secret result');
INSERT INTO public.invoices (id, patient_id, created_by) VALUES
  ('00000000-0000-0000-0000-00000000d101', '00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-0000000000e5');
INSERT INTO public.payment_transactions (patient_id, amount) VALUES ('00000000-0000-0000-0000-00000000d001', 100);
INSERT INTO public.follow_ups (patient_id) VALUES ('00000000-0000-0000-0000-00000000d001');
INSERT INTO public.call_logs (phone) VALUES ('9811111111');
INSERT INTO public.ipd_admissions (patient_id) VALUES ('00000000-0000-0000-0000-00000000d001');
INSERT INTO public.pharmacy_inventory (id, medicine_name, batch_number, expiry_date)
  VALUES ('00000000-0000-0000-0000-00000000d201', 'Paracetamol', 'B1', current_date + 365);
INSERT INTO public.pharmacy_dispenses (patient_id, inventory_id, medicine_name, batch_number, quantity)
  VALUES ('00000000-0000-0000-0000-00000000d001', '00000000-0000-0000-0000-00000000d201', 'Paracetamol', 'B1', 1);
INSERT INTO public.referral_summaries (summary_id, patient_name) VALUES ('RS-1', 'RLS Patient');

-- ---------- 1. read matrix: (user, table, should_see_rows) ----------
CREATE TEMP TABLE rls_matrix (who TEXT, uid UUID, tbl TEXT, visible BOOLEAN);
GRANT SELECT ON rls_matrix TO authenticated;
INSERT INTO rls_matrix (who, uid, tbl, visible)
SELECT u.who, u.uid, x.tbl, x.who_sees @> ARRAY[u.who]
FROM (VALUES
  ('admin', '00000000-0000-0000-0000-0000000000e1'::uuid), ('telecaller', '00000000-0000-0000-0000-0000000000e2'),
  ('labtech', '00000000-0000-0000-0000-0000000000e3'), ('pharmacist', '00000000-0000-0000-0000-0000000000e4'),
  ('billing', '00000000-0000-0000-0000-0000000000e5'), ('nurse', '00000000-0000-0000-0000-0000000000e6'),
  ('doctor', '00000000-0000-0000-0000-0000000000e7'), ('reception', '00000000-0000-0000-0000-0000000000e8'),
  ('marketing', '00000000-0000-0000-0000-0000000000e9'), ('accountant', '00000000-0000-0000-0000-0000000000ea'),
  ('norole', '00000000-0000-0000-0000-0000000000eb')
) AS u(who, uid)
CROSS JOIN (VALUES
  -- Expected readers written out by hand from the UI module matrix (not derived from the migration).
  ('patients',             ARRAY['admin','telecaller','labtech','pharmacist','billing','nurse','doctor','reception','marketing','accountant']),
  ('enquiries',            ARRAY['admin','telecaller','reception','marketing']),
  ('appointments',         ARRAY['admin','telecaller','labtech','pharmacist','billing','nurse','doctor','reception','marketing','accountant']),
  ('lab_orders',           ARRAY['admin','labtech','nurse','doctor']),
  ('invoices',             ARRAY['admin','pharmacist','billing','doctor','reception','accountant']),
  ('payment_transactions', ARRAY['admin','pharmacist','billing','doctor','reception','accountant']),
  ('follow_ups',           ARRAY['admin','telecaller','nurse','reception','marketing']),
  ('call_logs',            ARRAY['admin','telecaller','reception','marketing']),
  ('ipd_admissions',       ARRAY['admin','nurse','doctor','reception']),
  ('pharmacy_inventory',   ARRAY['admin','pharmacist','billing','doctor','accountant']),
  ('pharmacy_dispenses',   ARRAY['admin','pharmacist','billing','doctor','accountant']),
  ('referral_summaries',   ARRAY['admin','labtech','nurse','doctor'])
) AS x(tbl, who_sees);

CREATE OR REPLACE FUNCTION tests.check_matrix() RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE r RECORD; n BIGINT; failures TEXT := ''; checked INT := 0;
BEGIN
  FOR r IN SELECT * FROM rls_matrix ORDER BY tbl, who LOOP
    PERFORM set_config('request.jwt.claim.sub', r.uid::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    EXECUTE format('SELECT count(*) FROM public.%I', r.tbl) INTO n;
    EXECUTE 'RESET ROLE';
    checked := checked + 1;
    IF (n > 0) IS DISTINCT FROM r.visible THEN
      failures := failures || format(E'\n  %s on %s: expected visible=%s, saw %s rows', r.who, r.tbl, r.visible, n);
    END IF;
  END LOOP;
  IF failures <> '' THEN RAISE EXCEPTION 'FAIL read matrix:%', failures; END IF;
  RETURN format('ok read matrix (%s role/table checks)', checked);
END; $$;
BEGIN; SELECT tests.check_matrix(); ROLLBACK;

-- ---------- 2. writes ----------
-- Telecaller cannot create lab orders or touch invoices.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000e2');
SELECT tests.expect_error($$INSERT INTO public.lab_orders (patient_id, test_name) VALUES ('00000000-0000-0000-0000-00000000d001','X')$$, '42501', 'telecaller cannot insert lab_orders');
SELECT tests.expect_error($$INSERT INTO public.invoices (patient_id) VALUES ('00000000-0000-0000-0000-00000000d001')$$, '42501', 'telecaller cannot insert invoices');
WITH u AS (UPDATE public.lab_orders SET result_summary = 'tampered' RETURNING 1) SELECT tests.ok((SELECT count(*) FROM u) = 0, 'telecaller cannot update lab_orders');
ROLLBACK;

-- Doctor can order a lab test (OPD consult flow) and update it.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000e7');
WITH i AS (INSERT INTO public.lab_orders (patient_id, test_name) VALUES ('00000000-0000-0000-0000-00000000d001','CBC') RETURNING created_by)
SELECT tests.ok((SELECT created_by FROM i) = '00000000-0000-0000-0000-0000000000e7', 'doctor inserts lab order; created_by defaults to auth.uid()');
ROLLBACK;

-- Lab technician auto-invoices an order: may insert, sees only own invoices, cannot edit others'.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000e3');
SELECT tests.ok((SELECT count(*) FROM public.invoices) = 0, 'labtech sees no invoices before creating one');
WITH i AS (INSERT INTO public.invoices (patient_id, total) VALUES ('00000000-0000-0000-0000-00000000d001', 250) RETURNING id)
SELECT tests.ok((SELECT count(*) FROM i) = 1, 'labtech inserts invoice and reads it back (insert ... select)');
SELECT tests.ok((SELECT count(*) FROM public.invoices) = 1, 'labtech sees only own invoice');
WITH u AS (UPDATE public.invoices SET total = 0 WHERE id = '00000000-0000-0000-0000-00000000d101' RETURNING 1)
SELECT tests.ok((SELECT count(*) FROM u) = 0, 'labtech cannot update billing''s invoice');
SELECT tests.expect_error($$INSERT INTO public.invoices (patient_id, created_by) VALUES ('00000000-0000-0000-0000-00000000d001','00000000-0000-0000-0000-0000000000e5')$$, '42501', 'labtech cannot insert invoice as someone else');
ROLLBACK;

-- Delete is admin-only.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000e8');
WITH d AS (DELETE FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000d001' RETURNING 1)
SELECT tests.ok((SELECT count(*) FROM d) = 0, 'receptionist cannot delete patients');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000e1');
WITH d AS (DELETE FROM public.referral_summaries WHERE summary_id = 'RS-1' RETURNING 1)
SELECT tests.ok((SELECT count(*) FROM d) = 1, 'admin can delete');
ROLLBACK;

-- Public enquiry form still works for anon; anon still cannot read enquiries.
BEGIN; SET LOCAL ROLE anon;
INSERT INTO public.enquiries (full_name, phone) VALUES ('Web Lead', '9833333333');
SELECT tests.ok(true, 'anon can submit enquiry');
SELECT tests.expect_error('SELECT public.has_module(gen_random_uuid(), ''patients'')', '42501', 'anon cannot call has_module');
ROLLBACK;

-- ---------- 3. patients keep own-row access only ----------
-- Signup trigger creates the patient role + a fresh own record.
INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  VALUES ('00000000-0000-0000-0000-0000000000ec', 'm9844444444@patient.local', now(),
          '{"full_name":"RLS Self","mobile":"9844444444"}');
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000ec');
SELECT tests.ok((SELECT count(*) FROM public.patients WHERE id = '00000000-0000-0000-0000-00000000d001') = 0, 'patient cannot read other patients');
SELECT tests.ok((SELECT count(*) FROM public.lab_orders) = 0, 'patient cannot read other patients'' lab orders');
SELECT tests.ok((SELECT count(*) FROM public.call_logs) + (SELECT count(*) FROM public.enquiries) + (SELECT count(*) FROM public.referral_summaries) = 0, 'patient cannot read staff tables');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000ec');
SELECT tests.ok((SELECT count(*) FROM public.patients) = 1, 'patient still reads own record');
ROLLBACK;

SELECT 'ALL ROLE-RLS SQL TESTS PASSED';
