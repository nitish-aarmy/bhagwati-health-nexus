-- ============================================================================
-- DATA-3: server-side audit trail for clinical, billing and access tables.
--
-- Every INSERT / UPDATE / DELETE on the tables below writes one audit_logs row
-- from inside the same transaction, so it cannot be skipped by a client and is
-- rolled back together with the change it describes.
--
-- Privacy (DPDP): the audit row records WHO (auth.uid()), WHAT (table, row id,
-- operation, names of changed columns) and the values of a small allow-list of
-- operational fields (status, ward/bed, amounts, role). It never copies clinical
-- text, names, phone numbers or results into the log.
--
-- audit_logs becomes append-only: UPDATE and DELETE are refused for everyone
-- except a superuser maintenance session (retention purges need legal sign-off).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _uid UUID := auth.uid();
  _old JSONB := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END;
  _new JSONB := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END;
  _row JSONB := coalesce(_new, _old);
  _changed TEXT[];
  _tracked TEXT[] := ARRAY['admission_status', 'status', 'ward', 'bed_number', 'discharged_at',
                           'total', 'paid_amount', 'discount', 'amount', 'payment_mode',
                           'transaction_type', 'role', 'user_id', 'patient_id', 'uhid',
                           'scheduled_at', 'due_date', 'is_active'];
  _values JSONB := '{}'::jsonb;
  _key TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(k ORDER BY k) INTO _changed
    FROM jsonb_object_keys(_new) k
    WHERE k NOT IN ('updated_at') AND (_new -> k) IS DISTINCT FROM (_old -> k);
    IF _changed IS NULL THEN
      RETURN NEW; -- no-op update
    END IF;
  END IF;

  FOREACH _key IN ARRAY _tracked LOOP
    IF _row ? _key AND (TG_OP <> 'UPDATE' OR _key = ANY(_changed)) THEN
      IF TG_OP = 'UPDATE' THEN
        _values := _values || jsonb_build_object(_key,
          jsonb_build_object('old', _old -> _key, 'new', _new -> _key));
      ELSE
        _values := _values || jsonb_build_object(_key, _row -> _key);
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_logs (actor_id, actor_name, action, entity, entity_id, metadata)
  VALUES (
    _uid,
    (SELECT full_name FROM public.profiles WHERE id = _uid),
    TG_TABLE_NAME || '.' || lower(TG_OP),
    TG_TABLE_NAME,
    _row ->> 'id',
    jsonb_build_object('source', 'trigger', 'values', _values)
      || CASE WHEN _changed IS NOT NULL THEN jsonb_build_object('changed', to_jsonb(_changed))
              ELSE '{}'::jsonb END
  );
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  _t TEXT;
BEGIN
  FOREACH _t IN ARRAY ARRAY['patients', 'appointments', 'ipd_admissions', 'lab_orders',
                            'invoices', 'payment_transactions', 'referral_summaries',
                            'follow_ups', 'user_roles']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', _t || '_audit', _t);
    EXECUTE format(
      'CREATE TRIGGER %I AFTER INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.audit_row_change()', _t || '_audit', _t);
  END LOOP;
END $$;

-- Append-only audit log.
CREATE OR REPLACE FUNCTION public.audit_logs_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_setting('is_superuser', true) = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only' USING ERRCODE = '42501';
END;
$$;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM authenticated, anon;
DROP TRIGGER IF EXISTS audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_append_only();

CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON public.audit_logs (entity, entity_id);
