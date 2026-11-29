-- ============================================================================
-- Migration: Sprint 2 IPD Notes, Pharmacy Inventory & Pharmacy Dispenses
--   1. Extend public.ipd_admissions with nursing_notes and doctor_notes
--   2. Create public.pharmacy_inventory with batch/stock/price constraints & RLS
--   3. Create public.pharmacy_dispenses with FKs, constraints, indexes & RLS
--   4. Add additive lookup indexes on public.referral_summaries
-- ============================================================================

-- 1. Extend IPD Admissions with clinical notes (preserve existing notes & ward values)
ALTER TABLE public.ipd_admissions
  ADD COLUMN IF NOT EXISTS nursing_notes TEXT,
  ADD COLUMN IF NOT EXISTS doctor_notes TEXT;

-- 2. Pharmacy Inventory (Batch-level medicine stock & expiry tracking)
CREATE TABLE IF NOT EXISTS public.pharmacy_inventory (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  medicine_name TEXT NOT NULL,
  generic_name TEXT,
  category TEXT,
  manufacturer TEXT,
  batch_number TEXT NOT NULL,
  expiry_date DATE NOT NULL,
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  reorder_level INTEGER NOT NULL DEFAULT 10 CHECK (reorder_level >= 0),
  unit_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  gst_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (gst_percent >= 0),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT pharmacy_inventory_medicine_batch_key UNIQUE (medicine_name, batch_number)
);

CREATE INDEX IF NOT EXISTS pharmacy_inventory_batch_idx
  ON public.pharmacy_inventory (batch_number);
CREATE INDEX IF NOT EXISTS pharmacy_inventory_expiry_idx
  ON public.pharmacy_inventory (expiry_date);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pharmacy_inventory TO authenticated;
GRANT ALL ON public.pharmacy_inventory TO service_role;
ALTER TABLE public.pharmacy_inventory ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pharmacy_inventory_staff_all" ON public.pharmacy_inventory;
CREATE POLICY "pharmacy_inventory_staff_all" ON public.pharmacy_inventory
  FOR ALL TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

DROP TRIGGER IF EXISTS pharmacy_inventory_updated_at ON public.pharmacy_inventory;
CREATE TRIGGER pharmacy_inventory_updated_at
  BEFORE UPDATE ON public.pharmacy_inventory
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Pharmacy Dispenses (Prescription-linked dispensing & Chitra Bill sync)
CREATE TABLE IF NOT EXISTS public.pharmacy_dispenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  inventory_id UUID NOT NULL REFERENCES public.pharmacy_inventory(id) ON DELETE RESTRICT,
  medicine_name TEXT NOT NULL,
  batch_number TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  prescription_ref TEXT,
  dispensed_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  invoice_number TEXT,
  notes TEXT,
  dispensed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pharmacy_dispenses_patient_idx
  ON public.pharmacy_dispenses (patient_id);
CREATE INDEX IF NOT EXISTS pharmacy_dispenses_inventory_idx
  ON public.pharmacy_dispenses (inventory_id);
CREATE INDEX IF NOT EXISTS pharmacy_dispenses_invoice_idx
  ON public.pharmacy_dispenses (invoice_id);
CREATE INDEX IF NOT EXISTS pharmacy_dispenses_dispensed_at_idx
  ON public.pharmacy_dispenses (dispensed_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pharmacy_dispenses TO authenticated;
GRANT ALL ON public.pharmacy_dispenses TO service_role;
ALTER TABLE public.pharmacy_dispenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pharmacy_dispenses_staff_all" ON public.pharmacy_dispenses;
CREATE POLICY "pharmacy_dispenses_staff_all" ON public.pharmacy_dispenses
  FOR ALL TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

DROP TRIGGER IF EXISTS pharmacy_dispenses_updated_at ON public.pharmacy_dispenses;
CREATE TRIGGER pharmacy_dispenses_updated_at
  BEFORE UPDATE ON public.pharmacy_dispenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Additive lookup indexes for referral_summaries
CREATE INDEX IF NOT EXISTS referral_summaries_patient_idx
  ON public.referral_summaries (patient_id);
CREATE INDEX IF NOT EXISTS referral_summaries_updated_idx
  ON public.referral_summaries (updated_at DESC);
