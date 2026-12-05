-- ============================================================================
-- BILL-1 (Phase 1 blueprint): atomic Chitra Bill creation and settlement.
--
-- Before this migration the Billing screen wrote the invoice and its payment
-- transaction as two separate client calls (src/routes/_authenticated/billing.tsx),
-- so a failure between them left an invoice without its ledger row (or a paid
-- amount without a payment). These two functions do each flow inside ONE
-- transaction, exactly like public.pharmacy_dispense():
--
-- public.billing_create_invoice(): role check -> validate -> insert invoice ->
--   insert payment transaction when paid > 0 -> audit 'invoice.created'.
-- public.billing_settle_invoice(): role check -> lock invoice (FOR UPDATE) ->
--   mark paid -> insert the settlement payment for the remaining balance ->
--   audit 'invoice.settled'. The row lock stops two clicks from recording the
--   settlement payment twice.
--
-- Totals mirror the Billing screen (no behaviour change): subtotal = sum of
-- valid line amounts, total = max(subtotal - discount, 0), paid is stored as
-- entered, status = paid (paid >= total) | partial (paid > 0) | unpaid.
-- Offline twin: createLocalBillingInvoice / settleLocalBillingInvoice in
-- src/integrations/supabase/client.ts.
-- Direct INSERT/UPDATE on invoices stays granted for now: the laboratory order
-- flow and the offline pharmacy fallback still write invoices directly
-- (moving them behind functions/the API is Phase 2).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.billing_create_invoice(
  _patient_id UUID,
  _items JSONB,
  _discount NUMERIC DEFAULT 0,
  _paid_amount NUMERIC DEFAULT 0,
  _payment_mode TEXT DEFAULT 'cash'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
  _actor TEXT;
  _mode TEXT := lower(btrim(coalesce(_payment_mode, '')));
  _clean_items JSONB;
  _item_count INTEGER;
  _subtotal NUMERIC(12,2);
  _disc NUMERIC(12,2) := round(coalesce(_discount, 0), 2);
  _paid NUMERIC(12,2) := round(coalesce(_paid_amount, 0), 2);
  _total NUMERIC(12,2);
  _status public.invoice_status;
  _invoice public.invoices%ROWTYPE;
BEGIN
  IF _uid IS NULL OR NOT public.has_module(_uid, 'billing') THEN
    RAISE EXCEPTION 'Not allowed to create bills' USING ERRCODE = '42501';
  END IF;
  IF _patient_id IS NULL THEN
    RAISE EXCEPTION 'Select a patient' USING ERRCODE = '22023';
  END IF;
  IF _items IS NULL OR jsonb_typeof(_items) <> 'array' THEN
    RAISE EXCEPTION 'Bill items must be a list' USING ERRCODE = '22023';
  END IF;
  IF _disc < 0 THEN
    RAISE EXCEPTION 'Discount must be a non-negative number' USING ERRCODE = '22023';
  END IF;
  IF _paid < 0 THEN
    RAISE EXCEPTION 'Received amount must be a non-negative number' USING ERRCODE = '22023';
  END IF;
  IF _mode = '' THEN _mode := 'cash'; END IF;
  IF _mode NOT IN ('cash', 'upi', 'card', 'insurance') THEN
    RAISE EXCEPTION 'Unsupported payment mode %', _payment_mode USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.patients p WHERE p.id = _patient_id) THEN
    RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
  END IF;

  -- Same filter as the screen: trimmed description and amount > 0.
  SELECT coalesce(jsonb_agg(jsonb_build_object('description', d, 'amount', a) ORDER BY ord), '[]'::jsonb),
         count(*), coalesce(sum(a), 0)
    INTO _clean_items, _item_count, _subtotal
    FROM (
      SELECT btrim(coalesce(e.value->>'description', '')) AS d,
             coalesce(nullif(e.value->>'amount', '')::numeric, 0) AS a,
             e.ordinality AS ord
        FROM jsonb_array_elements(_items) WITH ORDINALITY AS e(value, ordinality)
    ) li
   WHERE li.d <> '' AND li.a > 0;
  IF _item_count = 0 THEN
    RAISE EXCEPTION 'Add at least one bill item with an amount greater than zero' USING ERRCODE = '22023';
  END IF;

  _total := greatest(round(_subtotal - _disc, 2), 0);
  _status := CASE WHEN _paid >= _total THEN 'paid'
                  WHEN _paid > 0 THEN 'partial'
                  ELSE 'unpaid' END::public.invoice_status;

  INSERT INTO public.invoices (patient_id, items, subtotal, discount, total, paid_amount,
                               payment_mode, status, created_by)
  VALUES (_patient_id, _clean_items, _subtotal, _disc, _total, _paid, _mode, _status, _uid)
  RETURNING * INTO _invoice;

  IF _paid > 0 THEN
    INSERT INTO public.payment_transactions (patient_id, invoice_id, transaction_type, amount,
                                             payment_mode, balance_after, notes, created_by)
    VALUES (_patient_id, _invoice.id, 'payment', _paid, _mode, greatest(_total - _paid, 0),
            'Initial payment at Chitra Bill creation', _uid);
  END IF;

  SELECT coalesce(p.full_name, u.email) INTO _actor
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = _uid;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, metadata)
  VALUES (_uid, _actor, 'invoice.created', 'invoices', _invoice.id::text,
          jsonb_build_object('total', _total, 'paid', _paid, 'itemCount', _item_count,
                             'source', 'server'));

  RETURN to_jsonb(_invoice);
END;
$$;

CREATE OR REPLACE FUNCTION public.billing_settle_invoice(_invoice_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
  _actor TEXT;
  _invoice public.invoices%ROWTYPE;
  _remaining NUMERIC(12,2);
BEGIN
  IF _uid IS NULL OR NOT public.has_module(_uid, 'billing') THEN
    RAISE EXCEPTION 'Not allowed to record payments' USING ERRCODE = '42501';
  END IF;
  IF _invoice_id IS NULL THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
  END IF;

  -- Serialises concurrent "Mark paid" clicks on the same invoice.
  SELECT * INTO _invoice FROM public.invoices WHERE id = _invoice_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
  END IF;

  _remaining := greatest(round(_invoice.total - _invoice.paid_amount, 2), 0);

  UPDATE public.invoices
     SET paid_amount = total, status = 'paid'
   WHERE id = _invoice.id
   RETURNING * INTO _invoice;

  IF _remaining > 0 THEN
    INSERT INTO public.payment_transactions (patient_id, invoice_id, transaction_type, amount,
                                             payment_mode, balance_after, notes, created_by)
    VALUES (_invoice.patient_id, _invoice.id, 'payment', _remaining, 'cash', 0,
            'Settlement payment', _uid);
  END IF;

  SELECT coalesce(p.full_name, u.email) INTO _actor
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = _uid;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, metadata)
  VALUES (_uid, _actor, 'invoice.settled', 'invoices', _invoice.id::text,
          jsonb_build_object('settledAmount', _remaining, 'source', 'server'));

  RETURN to_jsonb(_invoice);
END;
$$;

REVOKE ALL ON FUNCTION public.billing_create_invoice(UUID, JSONB, NUMERIC, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_create_invoice(UUID, JSONB, NUMERIC, NUMERIC, TEXT)
  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.billing_settle_invoice(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.billing_settle_invoice(UUID) TO authenticated, service_role;
