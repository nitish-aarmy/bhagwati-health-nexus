-- ============================================================================
-- DATA-2 / DATA-3: atomic pharmacy dispensing + billing with server-side audit.
--
-- public.pharmacy_dispense() does, inside ONE transaction (the function call):
--   1. role check (pharmacy module, same matrix as RLS / src/lib/roles.ts)
--   2. lock the batch row (SELECT ... FOR UPDATE), reject expired / short stock
--   3. decrement stock
--   4. create the Chitra Bill invoice (+ payment transaction when paid > 0)
--   5. record the pharmacy_dispenses row
--   6. write audit_logs rows (pharmacy.dispensed, invoice.created)
-- Any failure raises and Postgres rolls back every step; there is no partial
-- state for the client to compensate. Totals mirror computeDispenseTotals() in
-- src/routes/_authenticated/pharmacy.tsx.
--
-- Direct client writes to pharmacy_dispenses are revoked: dispense rows are a
-- ledger produced only by this function. Inventory edits (add/adjust batches)
-- stay direct but are now audited server-side by a trigger.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.pharmacy_dispense(
  _patient_id UUID,
  _inventory_id UUID,
  _quantity INTEGER,
  _appointment_id UUID DEFAULT NULL,
  _prescription_ref TEXT DEFAULT NULL,
  _discount NUMERIC DEFAULT 0,
  _paid_amount NUMERIC DEFAULT NULL,
  _payment_mode TEXT DEFAULT 'cash',
  _notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
  _actor TEXT;
  _batch public.pharmacy_inventory%ROWTYPE;
  _today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  _mode TEXT := lower(btrim(coalesce(_payment_mode, '')));
  _ref TEXT := nullif(btrim(coalesce(_prescription_ref, '')), '');
  _clean_notes TEXT := nullif(btrim(coalesce(_notes, '')), '');
  _subtotal NUMERIC(12,2);
  _tax NUMERIC(12,2);
  _gross NUMERIC(12,2);
  _disc NUMERIC(12,2);
  _total NUMERIC(12,2);
  _tendered NUMERIC(12,2);
  _paid NUMERIC(12,2);
  _change NUMERIC(12,2);
  _balance NUMERIC(12,2);
  _status public.invoice_status;
  _invoice public.invoices%ROWTYPE;
  _dispense public.pharmacy_dispenses%ROWTYPE;
  _patient JSONB;
BEGIN
  IF _uid IS NULL OR NOT public.has_module(_uid, 'pharmacy') THEN
    RAISE EXCEPTION 'Not allowed to dispense medicines' USING ERRCODE = '42501';
  END IF;
  IF _patient_id IS NULL THEN
    RAISE EXCEPTION 'Select a patient before dispensing' USING ERRCODE = '22023';
  END IF;
  IF _inventory_id IS NULL THEN
    RAISE EXCEPTION 'Select a medicine batch before dispensing' USING ERRCODE = '22023';
  END IF;
  IF _quantity IS NULL OR _quantity <= 0 THEN
    RAISE EXCEPTION 'Dispense quantity must be a whole number greater than zero' USING ERRCODE = '22023';
  END IF;
  IF _discount IS NULL OR _discount < 0 THEN
    RAISE EXCEPTION 'Discount must be a finite non-negative number' USING ERRCODE = '22023';
  END IF;
  IF _paid_amount IS NOT NULL AND _paid_amount < 0 THEN
    RAISE EXCEPTION 'Paid amount must be a finite non-negative number' USING ERRCODE = '22023';
  END IF;
  IF _mode = '' THEN _mode := 'cash'; END IF;
  IF _mode NOT IN ('cash', 'upi', 'card', 'insurance') THEN
    RAISE EXCEPTION 'Unsupported payment mode %', _payment_mode USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_build_object('full_name', p.full_name, 'uhid', p.uhid, 'phone', p.phone)
    INTO _patient FROM public.patients p WHERE p.id = _patient_id;
  IF _patient IS NULL THEN
    RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
  END IF;
  IF _appointment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.appointments a WHERE a.id = _appointment_id AND a.patient_id = _patient_id
  ) THEN
    RAISE EXCEPTION 'Linked prescription does not belong to this patient' USING ERRCODE = '22023';
  END IF;

  -- Serialises concurrent dispenses of the same batch.
  SELECT * INTO _batch FROM public.pharmacy_inventory WHERE id = _inventory_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected medicine batch could not be found' USING ERRCODE = 'P0002';
  END IF;
  IF _batch.expiry_date < _today THEN
    RAISE EXCEPTION 'Batch % (%) expired on % and cannot be dispensed',
      _batch.batch_number, _batch.medicine_name, to_char(_batch.expiry_date, 'DD/MM/YYYY')
      USING ERRCODE = '22023';
  END IF;
  IF _batch.stock_quantity < _quantity THEN
    RAISE EXCEPTION 'Insufficient stock for % (Batch %): % available, % requested',
      _batch.medicine_name, _batch.batch_number, _batch.stock_quantity, _quantity
      USING ERRCODE = '22023';
  END IF;

  _subtotal := round(_batch.unit_price * _quantity, 2);
  _tax := CASE WHEN coalesce(_batch.gst_percent, 0) = 0 THEN 0
               ELSE round(_subtotal * _batch.gst_percent / 100, 2) END;
  _gross := round(_subtotal + _tax, 2);
  _disc := least(round(_discount, 2), _gross);
  _total := greatest(round(_gross - _disc, 2), 0);
  _tendered := round(coalesce(_paid_amount, _total), 2);
  _paid := least(_tendered, _total);
  _change := CASE WHEN _tendered > _total THEN round(_tendered - _total, 2) ELSE 0 END;
  _balance := greatest(round(_total - _paid, 2), 0);
  _status := CASE WHEN _paid >= _total THEN 'paid'
                  WHEN _paid > 0 THEN 'partial'
                  ELSE 'unpaid' END::public.invoice_status;

  UPDATE public.pharmacy_inventory
     SET stock_quantity = stock_quantity - _quantity
   WHERE id = _batch.id
   RETURNING * INTO _batch;

  INSERT INTO public.invoices (patient_id, items, subtotal, discount, tax, total, paid_amount,
                               payment_mode, status, notes, created_by)
  VALUES (
    _patient_id,
    jsonb_build_array(jsonb_build_object(
      'description', format('%s (Batch %s) x %s', _batch.medicine_name, _batch.batch_number, _quantity),
      'amount', _subtotal)),
    _subtotal, _disc, _tax, _total, _paid, _mode, _status,
    format('Pharmacy Dispense (%s)', coalesce(_ref, 'Direct')),
    _uid
  )
  RETURNING * INTO _invoice;

  IF _paid > 0 THEN
    INSERT INTO public.payment_transactions (patient_id, invoice_id, transaction_type, amount,
                                             payment_mode, balance_after, notes, created_by)
    VALUES (_patient_id, _invoice.id, 'payment', _paid, _mode, _balance,
            format('Pharmacy dispense payment (%s)', _invoice.invoice_number), _uid);
  END IF;

  INSERT INTO public.pharmacy_dispenses (patient_id, appointment_id, inventory_id, medicine_name,
                                         batch_number, quantity, unit_price, total_amount,
                                         prescription_ref, dispensed_by, invoice_id,
                                         invoice_number, notes)
  VALUES (_patient_id, _appointment_id, _batch.id, _batch.medicine_name, _batch.batch_number,
          _quantity, _batch.unit_price, _total, _ref, _uid, _invoice.id,
          _invoice.invoice_number, _clean_notes)
  RETURNING * INTO _dispense;

  SELECT full_name INTO _actor FROM public.profiles WHERE id = _uid;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, metadata) VALUES
    (_uid, _actor, 'pharmacy.dispensed', 'pharmacy_dispenses', _dispense.id::text,
     jsonb_build_object('inventoryId', _batch.id, 'medicineName', _batch.medicine_name,
       'batchNumber', _batch.batch_number, 'quantity', _quantity,
       'prevStock', _batch.stock_quantity + _quantity, 'nextStock', _batch.stock_quantity,
       'appointmentId', _appointment_id, 'prescriptionRef', _ref,
       'invoiceId', _invoice.id, 'invoiceNumber', _invoice.invoice_number, 'total', _total,
       'source', 'server')),
    (_uid, _actor, 'invoice.created', 'invoices', _invoice.id::text,
     jsonb_build_object('source', 'pharmacy', 'invoiceNumber', _invoice.invoice_number,
       'total', _total, 'paid', _paid, 'status', _status));

  RETURN jsonb_build_object(
    'dispense', to_jsonb(_dispense) || jsonb_build_object('patients', _patient),
    'invoice', to_jsonb(_invoice) || jsonb_build_object('patients', _patient),
    'batch', to_jsonb(_batch),
    'totals', jsonb_build_object('subtotal', _subtotal, 'tax', _tax, 'discount', _disc,
      'total', _total, 'paid', _paid, 'balance', _balance, 'changeDue', _change,
      'status', _status)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pharmacy_dispense(UUID, UUID, INTEGER, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pharmacy_dispense(UUID, UUID, INTEGER, UUID, TEXT, NUMERIC, NUMERIC, TEXT, TEXT)
  TO authenticated, service_role;

-- Dispense rows are only created by pharmacy_dispense(); staff can still read them.
REVOKE INSERT, UPDATE, DELETE ON public.pharmacy_dispenses FROM authenticated;

-- DATA-3: server-side audit of batch creation, stock/price edits and deletion.
CREATE OR REPLACE FUNCTION public.audit_pharmacy_inventory_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
  _row public.pharmacy_inventory%ROWTYPE := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  _meta JSONB;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.stock_quantity IS NOT DISTINCT FROM OLD.stock_quantity
     AND NEW.unit_price IS NOT DISTINCT FROM OLD.unit_price
     AND NEW.expiry_date IS NOT DISTINCT FROM OLD.expiry_date
     AND NEW.batch_number IS NOT DISTINCT FROM OLD.batch_number THEN
    RETURN NEW;
  END IF;
  _meta := jsonb_build_object('medicineName', _row.medicine_name, 'batchNumber', _row.batch_number,
                              'source', 'trigger');
  IF TG_OP = 'UPDATE' THEN
    _meta := _meta || jsonb_build_object(
      'prevStock', OLD.stock_quantity, 'nextStock', NEW.stock_quantity,
      'prevUnitPrice', OLD.unit_price, 'nextUnitPrice', NEW.unit_price,
      'prevExpiry', OLD.expiry_date, 'nextExpiry', NEW.expiry_date);
  ELSE
    _meta := _meta || jsonb_build_object('stock', _row.stock_quantity, 'unitPrice', _row.unit_price,
                                         'expiry', _row.expiry_date);
  END IF;
  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, metadata)
  VALUES (_uid, (SELECT full_name FROM public.profiles WHERE id = _uid),
          'pharmacy_inventory.' || lower(TG_OP), 'pharmacy_inventory', _row.id::text, _meta);
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_pharmacy_inventory_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS pharmacy_inventory_audit ON public.pharmacy_inventory;
CREATE TRIGGER pharmacy_inventory_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.pharmacy_inventory
  FOR EACH ROW EXECUTE FUNCTION public.audit_pharmacy_inventory_change();
