-- SQL tests for BILL-1 (atomic Chitra Bill create + settle).
-- LOCAL PostgreSQL only: bash supabase/tests/run-local.sh
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000009b1', 'bill-billing@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000009b2', 'bill-telecaller@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000009b3', 'bill-patient@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000009b4', 'bill-reception@bhagwati.test', now()),
  ('00000000-0000-0000-0000-0000000009b5', 'bill-labtech@bhagwati.test', now());
DELETE FROM public.user_roles WHERE user_id::text LIKE '00000000-0000-0000-0000-0000000009b%';
INSERT INTO public.user_roles (user_id, role) VALUES
  ('00000000-0000-0000-0000-0000000009b1', 'billing'),
  ('00000000-0000-0000-0000-0000000009b2', 'telecaller'),
  ('00000000-0000-0000-0000-0000000009b3', 'patient'),
  ('00000000-0000-0000-0000-0000000009b4', 'receptionist'),
  ('00000000-0000-0000-0000-0000000009b5', 'lab_technician');
INSERT INTO public.profiles (id, full_name) VALUES
  ('00000000-0000-0000-0000-0000000009b1', 'Billing Clerk')
  ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name;
INSERT INTO public.patients (id, full_name, phone) VALUES
  ('00000000-0000-0000-0000-0000009b0001', 'Billing Patient', '9855555555');

-- Access control: only roles with the billing module.
BEGIN; SET LOCAL ROLE anon;
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]')$$, '42501', 'anon cannot bill');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b2');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]')$$, '42501', 'telecaller cannot bill');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b3');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]')$$, '42501', 'patient cannot bill');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b5');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]')$$, '42501', 'lab technician cannot use the billing desk');
ROLLBACK;

-- Happy path: invoice + payment + audit in one call; blank / zero lines dropped.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001',
  '[{"description":"  OPD Consultation Fee ","amount":300},{"description":"","amount":50},{"description":"CBC","amount":0},{"description":"CBC","amount":450}]',
  50, 500, 'upi') AS r \gset
SELECT tests.ok((:'r'::jsonb ->> 'invoice_number') LIKE 'INV-%', 'invoice number assigned');
SELECT tests.ok((:'r'::jsonb ->> 'subtotal')::numeric = 750, 'subtotal = valid lines only');
SELECT tests.ok((:'r'::jsonb ->> 'total')::numeric = 700, 'total = subtotal - discount');
SELECT tests.ok((:'r'::jsonb ->> 'status') = 'partial', 'partial when received < total');
SELECT tests.ok(jsonb_array_length(:'r'::jsonb -> 'items') = 2 AND (:'r'::jsonb #>> '{items,0,description}') = 'OPD Consultation Fee', 'items trimmed and filtered in order');
RESET ROLE;
SELECT tests.ok((SELECT count(*) FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-0000009b0001' AND paid_amount=500 AND payment_mode='upi' AND created_by='00000000-0000-0000-0000-0000000009b1') = 1, 'invoice stored with creator');
SELECT tests.ok((SELECT count(*) FROM public.payment_transactions WHERE patient_id='00000000-0000-0000-0000-0000009b0001' AND amount=500 AND balance_after=200 AND payment_mode='upi' AND notes='Initial payment at Chitra Bill creation') = 1, 'initial payment recorded');
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE action='invoice.created' AND actor_id='00000000-0000-0000-0000-0000000009b1' AND actor_name='Billing Clerk' AND (metadata->>'itemCount')::int = 2 AND metadata->>'source'='server') = 1, 'creation audited server-side');
ROLLBACK;

-- Status rules (same as the screen): paid when received >= total, unpaid when 0; no payment row for 0.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b4');
SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]', 0, 300, 'cash') AS r \gset
SELECT tests.ok((:'r'::jsonb ->> 'status') = 'paid', 'receptionist can bill; full payment is paid');
SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]', 400, 0) AS z \gset
SELECT tests.ok((:'z'::jsonb ->> 'total')::numeric = 0 AND (:'z'::jsonb ->> 'status') = 'paid', 'discount above subtotal clamps total to 0');
SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]', 0, 0) AS u \gset
SELECT tests.ok((:'u'::jsonb ->> 'status') = 'unpaid', 'nothing received is unpaid');
RESET ROLE;
SELECT tests.ok((SELECT count(*) FROM public.payment_transactions WHERE invoice_id = (:'u'::jsonb ->> 'id')::uuid) = 0, 'no payment row when nothing received');
ROLLBACK;

-- Rejections leave nothing behind.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT tests.expect_error($$SELECT public.billing_create_invoice(NULL,'[{"description":"OPD","amount":300}]')$$, '22023', 'patient required');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":" ","amount":300},{"description":"X","amount":0}]')$$, '22023', 'no valid line rejected');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','{"description":"OPD"}')$$, '22023', 'items must be an array');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]',-1)$$, '22023', 'negative discount rejected');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]',0,-5)$$, '22023', 'negative payment rejected');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]',0,0,'bitcoin')$$, '22023', 'unknown payment mode rejected');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0009','[{"description":"OPD","amount":300}]')$$, 'P0002', 'unknown patient rejected');
RESET ROLE;
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-0000009b0001'), 'no invoice after rejections');
ROLLBACK;

-- Atomicity: a failing payment insert rolls back the invoice and the audit row.
CREATE FUNCTION tests.fail_payment_insert() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
CREATE TRIGGER zz_fail BEFORE INSERT ON public.payment_transactions FOR EACH ROW EXECUTE FUNCTION tests.fail_payment_insert();
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT tests.expect_error($$SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":300}]',0,300)$$, 'P0001', 'injected payment failure surfaces');
RESET ROLE;
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.invoices WHERE patient_id='00000000-0000-0000-0000-0000009b0001'), 'invoice rolled back with failed payment');
SELECT tests.ok(NOT EXISTS (SELECT 1 FROM public.audit_logs WHERE action='invoice.created' AND actor_id='00000000-0000-0000-0000-0000000009b1'), 'no audit for failed bill');
ROLLBACK;
DROP TRIGGER zz_fail ON public.payment_transactions;

-- Settlement: marks paid, records only the remaining balance, then is a no-op.
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT public.billing_create_invoice('00000000-0000-0000-0000-0000009b0001','[{"description":"OPD","amount":1000}]', 0, 400, 'card') AS r \gset
SELECT public.billing_settle_invoice((:'r'::jsonb ->> 'id')::uuid) AS s \gset
SELECT tests.ok((:'s'::jsonb ->> 'status') = 'paid' AND (:'s'::jsonb ->> 'paid_amount')::numeric = 1000, 'settled invoice is fully paid');
SELECT public.billing_settle_invoice((:'r'::jsonb ->> 'id')::uuid) AS s2 \gset
RESET ROLE;
SELECT tests.ok((SELECT count(*) FROM public.payment_transactions WHERE invoice_id=(:'r'::jsonb ->> 'id')::uuid AND amount=600 AND payment_mode='cash' AND balance_after=0 AND notes='Settlement payment') = 1, 'settlement payment = remaining balance, recorded once');
SELECT tests.ok((SELECT count(*) FROM public.payment_transactions WHERE invoice_id=(:'r'::jsonb ->> 'id')::uuid) = 2, 'initial + one settlement payment');
SELECT tests.ok((SELECT count(*) FROM public.audit_logs WHERE action='invoice.settled' AND entity_id=(:'r'::jsonb ->> 'id')) = 2, 'each settle call audited');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b2');
SELECT tests.expect_error($$SELECT public.billing_settle_invoice('00000000-0000-0000-0000-0000009b00ff')$$, '42501', 'telecaller cannot settle');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT tests.expect_error($$SELECT public.billing_settle_invoice('00000000-0000-0000-0000-0000009b00ff')$$, 'P0002', 'unknown invoice rejected');
ROLLBACK;
-- Settlement atomicity: failing payment insert leaves the invoice unpaid.
CREATE TRIGGER zz_fail BEFORE INSERT ON public.payment_transactions FOR EACH ROW EXECUTE FUNCTION tests.fail_payment_insert();
BEGIN;
INSERT INTO public.invoices (id, patient_id, items, subtotal, total, paid_amount, status)
  VALUES ('00000000-0000-0000-0000-0000009b00aa','00000000-0000-0000-0000-0000009b0001','[]',500,500,0,'unpaid');
SELECT tests.as_user('00000000-0000-0000-0000-0000000009b1');
SELECT tests.expect_error($$SELECT public.billing_settle_invoice('00000000-0000-0000-0000-0000009b00aa')$$, 'P0001', 'injected settlement failure surfaces');
RESET ROLE;
SELECT tests.ok((SELECT status::text FROM public.invoices WHERE id='00000000-0000-0000-0000-0000009b00aa') = 'unpaid', 'invoice stays unpaid when settlement payment fails');
ROLLBACK;
DROP TRIGGER zz_fail ON public.payment_transactions;
DROP FUNCTION tests.fail_payment_insert();

SELECT tests.ok(
  (SELECT bool_and(prosecdef) FROM pg_proc WHERE proname IN ('billing_create_invoice','billing_settle_invoice')) AND
  pg_get_functiondef('public.billing_settle_invoice(uuid)'::regprocedure) ~* 'FOR UPDATE',
  'billing functions are SECURITY DEFINER and settlement locks the invoice row');
SELECT 'ALL ATOMIC BILLING SQL TESTS PASSED';
