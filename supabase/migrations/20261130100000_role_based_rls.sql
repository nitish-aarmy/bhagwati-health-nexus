-- ============================================================================
-- SEC-5: role-based RLS. Each staff role reaches only the tables its modules
-- need, mirroring MODULE_ACCESS in src/lib/roles.ts (a Vitest drift test keeps
-- the two in sync). Before this, every non-patient role (is_staff) had full
-- access to every clinical table through the API.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.role_module_access (
  role public.app_role NOT NULL,
  module TEXT NOT NULL,
  PRIMARY KEY (role, module)
);
ALTER TABLE public.role_module_access ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.role_module_access TO authenticated;
GRANT ALL ON public.role_module_access TO service_role;
DROP POLICY IF EXISTS role_module_access_read ON public.role_module_access;
CREATE POLICY role_module_access_read ON public.role_module_access
  FOR SELECT TO authenticated USING (true);

DELETE FROM public.role_module_access;
INSERT INTO public.role_module_access (role, module)
SELECT r::public.app_role, m.module
FROM (VALUES
-- MODULE_ACCESS:BEGIN (keep identical to src/lib/roles.ts)
  ('dashboard', ARRAY['super_admin','owner','admin','doctor','nurse','radiologist','pathologist','lab_technician','receptionist','telecaller','followup','marketing','billing','accountant','pharmacist']),
  ('patients', ARRAY['super_admin','owner','admin','doctor','nurse','radiologist','pathologist','lab_technician','receptionist','telecaller','followup','marketing','billing','accountant','pharmacist']),
  ('enquiries', ARRAY['super_admin','owner','admin','receptionist','telecaller','followup','marketing']),
  ('appointments', ARRAY['super_admin','owner','admin','doctor','nurse','radiologist','pathologist','lab_technician','receptionist','telecaller','followup','marketing']),
  ('ipd', ARRAY['super_admin','owner','admin','doctor','nurse','receptionist']),
  ('laboratory', ARRAY['super_admin','owner','admin','doctor','pathologist','lab_technician','radiologist','nurse']),
  ('pharmacy', ARRAY['super_admin','owner','admin','pharmacist','doctor','billing','accountant']),
  ('billing', ARRAY['super_admin','owner','admin','billing','accountant','pharmacist','receptionist']),
  ('followups', ARRAY['super_admin','owner','admin','receptionist','telecaller','followup','marketing','nurse']),
  ('calls', ARRAY['super_admin','owner','admin','receptionist','telecaller','followup','marketing']),
  ('administration', ARRAY['super_admin','owner','admin']),
  ('referrals', ARRAY['super_admin','owner','admin','doctor','nurse','radiologist','pathologist','lab_technician']),
  ('portal', ARRAY['patient'])
-- MODULE_ACCESS:END
) AS m(module, roles), unnest(m.roles) AS r;

CREATE OR REPLACE FUNCTION public.has_module(_user_id UUID, _module TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.role_module_access m ON m.role = ur.role
    WHERE ur.user_id = _user_id AND m.module = _module AND ur.role <> 'patient'
  );
$$;
REVOKE ALL ON FUNCTION public.has_module(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_module(UUID, TEXT) TO authenticated, service_role;

-- created_by defaults let "rows I created" policies work without app changes.
ALTER TABLE public.invoices ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.payment_transactions ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.lab_orders ALTER COLUMN created_by SET DEFAULT auth.uid();

-- Helper to (re)create the standard staff policy set on a table.
-- read_modules: SELECT; write_modules: INSERT/UPDATE; DELETE is admin-only.
CREATE OR REPLACE FUNCTION public._apply_module_policies(
  _table TEXT, _read_modules TEXT[], _write_modules TEXT[]
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  read_expr TEXT;
  write_expr TEXT;
BEGIN
  SELECT string_agg(format('public.has_module(auth.uid(), %L)', m), ' OR ') INTO read_expr FROM unnest(_read_modules) m;
  SELECT string_agg(format('public.has_module(auth.uid(), %L)', m), ' OR ') INTO write_expr FROM unnest(_write_modules) m;
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', _table || '_role_select', _table);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', _table || '_role_insert', _table);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', _table || '_role_update', _table);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', _table || '_admin_delete', _table);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (%s)', _table || '_role_select', _table, read_expr);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)', _table || '_role_insert', _table, write_expr);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)', _table || '_role_update', _table, write_expr, write_expr);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_admin(auth.uid()))', _table || '_admin_delete', _table);
END; $$;

-- Drop the old all-staff policies.
DROP POLICY IF EXISTS "patients_staff_all" ON public.patients;
DROP POLICY IF EXISTS "appointments_staff_all" ON public.appointments;
DROP POLICY IF EXISTS "lab_staff_all" ON public.lab_orders;
DROP POLICY IF EXISTS "invoices_staff_all" ON public.invoices;
DROP POLICY IF EXISTS "followups_staff_all" ON public.follow_ups;
DROP POLICY IF EXISTS "calls_staff_all" ON public.call_logs;
DROP POLICY IF EXISTS "ipd_staff_all" ON public.ipd_admissions;
DROP POLICY IF EXISTS "payment_tx_staff_all" ON public.payment_transactions;
DROP POLICY IF EXISTS "referral_summaries_staff_all" ON public.referral_summaries;
DROP POLICY IF EXISTS "pharmacy_inventory_staff_all" ON public.pharmacy_inventory;
DROP POLICY IF EXISTS "pharmacy_dispenses_staff_all" ON public.pharmacy_dispenses;
DROP POLICY IF EXISTS enquiries_staff_select ON public.enquiries;
DROP POLICY IF EXISTS enquiries_staff_update ON public.enquiries;
DROP POLICY IF EXISTS enquiries_staff_delete ON public.enquiries;

--                                 table                read modules                          write modules
SELECT public._apply_module_policies('patients',            ARRAY['patients'],                    ARRAY['patients']);
SELECT public._apply_module_policies('enquiries',           ARRAY['enquiries'],                   ARRAY['enquiries']);
SELECT public._apply_module_policies('appointments',        ARRAY['appointments','pharmacy'],     ARRAY['appointments']);
SELECT public._apply_module_policies('lab_orders',          ARRAY['laboratory','referrals'],      ARRAY['laboratory']);
SELECT public._apply_module_policies('invoices',            ARRAY['billing','pharmacy'],          ARRAY['billing','pharmacy']);
SELECT public._apply_module_policies('payment_transactions',ARRAY['billing','pharmacy'],          ARRAY['billing','pharmacy']);
SELECT public._apply_module_policies('follow_ups',          ARRAY['followups','calls'],           ARRAY['followups','calls']);
SELECT public._apply_module_policies('call_logs',           ARRAY['calls'],                       ARRAY['calls']);
SELECT public._apply_module_policies('ipd_admissions',      ARRAY['ipd'],                         ARRAY['ipd']);
SELECT public._apply_module_policies('pharmacy_inventory',  ARRAY['pharmacy'],                    ARRAY['pharmacy']);
SELECT public._apply_module_policies('pharmacy_dispenses',  ARRAY['pharmacy'],                    ARRAY['pharmacy']);
SELECT public._apply_module_policies('referral_summaries',  ARRAY['referrals'],                   ARRAY['referrals']);

-- The public enquiry form keeps working (enquiries_public_insert is untouched).
-- Laboratory auto-creates an invoice per order: lab roles may insert invoices
-- and read back only the invoices they created, not the whole ledger.
DROP POLICY IF EXISTS invoices_lab_insert ON public.invoices;
CREATE POLICY invoices_lab_insert ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (public.has_module(auth.uid(), 'laboratory') AND created_by = auth.uid());
DROP POLICY IF EXISTS invoices_lab_select_own ON public.invoices;
CREATE POLICY invoices_lab_select_own ON public.invoices FOR SELECT TO authenticated
  USING (public.has_module(auth.uid(), 'laboratory') AND created_by = auth.uid());

DROP FUNCTION public._apply_module_policies(TEXT, TEXT[], TEXT[]);
