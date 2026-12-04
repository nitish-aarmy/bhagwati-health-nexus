-- SQL tests for DATA-2/DATA-3 (atomic pharmacy dispense + server-side audit).
-- LOCAL PostgreSQL only: bash supabase/tests/run-local.sh
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'dsp-pharmacist@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000d2', 'dsp-telecaller@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000d3', 'dsp-patient@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000000d4', 'dsp-admin@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000000d%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'pharmacist'),
  ('00000000-0000-0000-0000-0000000000d2', 'telecaller'),
  ('00000000-0000-0000-0000-0000000000d3', 'patient'),
  ('00000000-0000-0000-0000-0000000000d4', 'admin');
INSERT INTO public.profiles (id, full_name) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'Dispense Pharmacist')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.patients (id, full_name, phone) VALUES
  ('00000000-0000-0000-0000-00000000c001', 'Dispense Patient', '9833333333'),
  ('00000000-0000-0000-0000-00000000c002', 'Other Patient', '9844444444');
INSERT INTO public.appointments (id, patient_id) VALUES
  ('00000000-0000-0000-0000-00000000c101', '00000000-0000-0000-0000-00000000c002');
INSERT INTO public.pharmacy_inventory (id, medicine_name, batch_number, expiry_date, stock_quantity, unit_price, gst_percent) VALUES
  ('00000000-0000-0000-0000-00000000b001', 'Paracetamol 650mg', 'PCM-1', current_date + 200, 50, 20, 0),
  ('00000000-0000-0000-0000-00000000b002', 'Old Syrup', 'OLD-1', current_date - 3, 10, 50, 0),
  ('00000000-0000-0000-0000-00000000b003', 'Taxed Cream', 'TAX-1', current_date + 200, 10, 99.99, 12);

-- Access control
BEGIN; SET LOCAL ROLE anon;
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1)$$, '42501', 'anon cannot dispense');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d2');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1)$$, '42501', 'telecaller cannot dispense');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d3');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1)$$, '42501', 'patient cannot dispense');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT tests.expect_error($$INSERT INTO public.pharmacy_dispenses (patient_id, inventory_id, medicine_name, batch_number, quantity) VALUES ('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001','x','y',1)$$, '42501', 'direct dispense insert is revoked');
ROLLBACK;

-- Happy path: stock, invoice, payment, dispense and audit in one call.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',10,
  NULL,'Dr. Test (Token #1)',0,NULL,'upi','after food') AS r \gset
SELECT tests.ok((:'r'::jsonb #>> '{totals,total}')::numeric = 200, 'total = 10 x 20');
SELECT tests.ok((:'r'::jsonb #>> '{totals,status}') = 'paid', 'defaults to fully paid');
SELECT tests.ok((:'r'::jsonb #>> '{batch,stock_quantity}')::int = 40, 'returned batch shows 40 left');
SELECT tests.ok((:'r'::jsonb #>> '{dispense,patients,full_name}') = 'Dispense Patient', 'dispense carries patient');
RESET ROLE;
SELECT tests.ok((SELECT stock_quantity FROM public.pharmacy_inventory WHERE id='00000000-0000-0000-0000-00000000b001') = 40, 'stock decremented');
SELECT tests.ok((SELECT count(*) FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-00000000c001' AND total=200 AND paid_amount=200 AND status='paid' AND payment_mode='upi' AND created_by='00000000-0000-0000-0000-0000000000d1') = 1, 'invoice created');
SELECT tests.ok((SELECT count(*) FROM public.payment_transactions WHERE patient_id='00000000-0000-0000-0000-00000000c001' AND amount=200 AND balance_after=0) = 1, 'payment recorded');
SELECT tests.ok((SELECT count(*) FROM public.pharmacy_dispenses WHERE patient_id='00000000-0000-0000-0000-00000000c001' AND quantity=10 AND dispensed_by='00000000-0000-0000-0000-0000000000d1' AND invoice_id IS NOT NULL) = 1, 'dispense recorded and linked');
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE action='pharmacy.dispensed' AND actor_id='00000000-0000-0000-0000-0000000000d1' AND actor_name='Dispense Pharmacist' AND (metadata->>'nextStock')::int = 40) = 1, 'dispense audited server-side');
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE action='invoice.created' AND metadata->>'source'='pharmacy') = 1, 'invoice audited server-side');
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE action='pharmacy_inventory.update' AND (metadata->>'prevStock')::int = 50 AND (metadata->>'nextStock')::int = 40) = 1, 'stock change audited by trigger');
ROLLBACK;

-- Partial payment, discount, GST rounding (mirrors computeDispenseTotals).
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b003',3,
  NULL,NULL,10,100,'cash',NULL) AS r \gset
-- subtotal 299.97, tax 36.00 (35.9964), gross 335.97, total 325.97, paid 100
SELECT tests.ok((:'r'::jsonb #>> '{totals,subtotal}')::numeric = 299.97, 'subtotal rounded');
SELECT tests.ok((:'r'::jsonb #>> '{totals,tax}')::numeric = 36.00, 'GST rounded to paise');
SELECT tests.ok((:'r'::jsonb #>> '{totals,total}')::numeric = 325.97, 'discount applied');
SELECT tests.ok((:'r'::jsonb #>> '{totals,balance}')::numeric = 225.97, 'balance due');
SELECT tests.ok((:'r'::jsonb #>> '{totals,status}') = 'partial', 'partial status');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1,
  NULL,NULL,0,0,'cash',NULL) AS r \gset
SELECT tests.ok((:'r'::jsonb #>> '{totals,status}') = 'unpaid', 'zero paid is unpaid');
RESET ROLE;
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.payment_transactions WHERE patient_id='00000000-0000-0000-0000-00000000c001'), 'no payment row when nothing paid');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1,
  NULL,NULL,0,500,'cash',NULL) AS r \gset
SELECT tests.ok((:'r'::jsonb #>> '{totals,changeDue}')::numeric = 480 AND (:'r'::jsonb #>> '{totals,paid}')::numeric = 20, 'over-tender gives change, records only total');
ROLLBACK;

-- Rejections leave no partial state.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',51)$$, '22023', 'over-stock rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b002',1)$$, '22023', 'expired batch rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',0)$$, '22023', 'zero quantity rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1,NULL,NULL,-1)$$, '22023', 'negative discount rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1,NULL,NULL,0,NULL,'bitcoin')$$, '22023', 'unknown payment mode rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',1,'00000000-0000-0000-0000-00000000c101')$$, '22023', 'prescription of another patient rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c009','00000000-0000-0000-0000-00000000b001',1)$$, 'P0002', 'unknown patient rejected');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b009',1)$$, 'P0002', 'unknown batch rejected');
RESET ROLE;
SELECT tests.ok((SELECT stock_quantity FROM public.pharmacy_inventory WHERE id='00000000-0000-0000-0000-00000000b001') = 50, 'stock untouched after rejections');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-00000000c001'), 'no invoice after rejections');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.pharmacy_dispenses WHERE patient_id='00000000-0000-0000-0000-00000000c001'), 'no dispense after rejections');
ROLLBACK;

-- Atomicity: if a late step fails, earlier steps roll back too.
CREATE FUNCTION tests.fail_dispense_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
CREATE TRIGGER zz_fail BEFORE INSERT ON public.pharmacy_dispenses FOR EACH ROW EXECUTE FUNCTION tests.fail_dispense_insert();
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
SELECT tests.expect_error($$SELECT public.pharmacy_dispense('00000000-0000-0000-0000-00000000c001','00000000-0000-0000-0000-00000000b001',5)$$, 'P0001', 'injected failure surfaces');
RESET ROLE;
SELECT tests.ok((SELECT stock_quantity FROM public.pharmacy_inventory WHERE id='00000000-0000-0000-0000-00000000b001') = 50, 'stock rolled back');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-00000000c001'), 'invoice rolled back');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.payment_transactions WHERE patient_id='00000000-0000-0000-0000-00000000c001'), 'payment rolled back');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE action='pharmacy.dispensed' AND actor_id='00000000-0000-0000-0000-0000000000d1'), 'no audit for failed dispense');
ROLLBACK;
DROP TRIGGER zz_fail ON public.pharmacy_dispenses;
DROP FUNCTION tests.fail_dispense_insert();

-- Inventory audit trigger: create + price edit + delete, ignores no-op edits.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d1');
INSERT INTO public.pharmacy_inventory (id, medicine_name, batch_number, expiry_date, stock_quantity, unit_price)
  VALUES ('00000000-0000-0000-0000-00000000b0aa', 'Audit Tab', 'AUD-1', current_date + 100, 5, 1);
UPDATE public.pharmacy_inventory SET notes = 'only a note' WHERE id = '00000000-0000-0000-0000-00000000b0aa';
UPDATE public.pharmacy_inventory SET unit_price = 2 WHERE id = '00000000-0000-0000-0000-00000000b0aa';
RESET ROLE; SELECT tests.as_user('00000000-0000-0000-0000-0000000000d4');
DELETE FROM public.pharmacy_inventory WHERE id = '00000000-0000-0000-0000-00000000b0aa';
RESET ROLE;
SELECT tests.ok((SELECT array_agg(action ORDER BY id) FROM public.audit_logs WHERE entity_id = '00000000-0000-0000-0000-00000000b0aa')
  = ARRAY['pharmacy_inventory.insert','pharmacy_inventory.update','pharmacy_inventory.delete'], 'inventory changes audited, no-op edit skipped');
SELECT tests.ok((SELECT array_agg(actor_id ORDER BY id) FROM public.audit_logs WHERE entity_id = '00000000-0000-0000-0000-00000000b0aa')
  = ARRAY['00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d1','00000000-0000-0000-0000-0000000000d4']::uuid[], 'inventory audit records the actor');
ROLLBACK;

-- Concurrency: the batch row is locked for the duration of a dispense.
SELECT tests.ok(
  (SELECT prosecdef FROM pg_proc WHERE proname = 'pharmacy_dispense') AND
  pg_get_functiondef('public.pharmacy_dispense(uuid,uuid,integer,uuid,text,numeric,numeric,text,text)'::regprocedure) ~* 'FOR UPDATE',
  'dispense is SECURITY DEFINER and locks the batch row');
SELECT 'ALL PHARMACY-DISPENSE SQL TESTS PASSED';
