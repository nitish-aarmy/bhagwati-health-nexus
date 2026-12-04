-- ============================================================================
-- Migration: Complete Bhagwati Hospital ERP Schema Parity for Supabase Cloud
-- Adds missing tables and columns introduced during offline/local development:
--   1. appointments.visit_type ('opd' | 'ipd')
--   2. public.ipd_admissions (with staff & patient portal RLS)
--   3. public.payment_transactions (ledger view for billing & patient portal)
--   4. public.password_reset_otps (mobile OTP password reset verification)
--   5. public.referral_summaries (cloud persistence for discharge/referral drafts)
--   6. Improved handle_new_user() trigger to auto-link mobile-first patient signups
-- ============================================================================

-- 1. Add visit_type to appointments
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS visit_type TEXT NOT NULL DEFAULT 'opd'
  CHECK (visit_type IN ('opd', 'ipd'));

-- 2. IPD Admissions table
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ipd_admission_status') THEN
    CREATE TYPE public.ipd_admission_status AS ENUM (
      'requested',
      'admitted',
      'under_treatment',
      'discharge_planned',
      'discharged',
      'cancelled'
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.ipd_admissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  admission_status TEXT NOT NULL DEFAULT 'requested',
  ward TEXT,
  bed_number TEXT,
  admitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  discharged_at TIMESTAMPTZ,
  attending_doctor TEXT,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ipd_admissions_patient_idx ON public.ipd_admissions (patient_id);
CREATE INDEX IF NOT EXISTS ipd_admissions_status_idx ON public.ipd_admissions (admission_status);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.ipd_admissions TO authenticated;
GRANT ALL ON public.ipd_admissions TO service_role;
ALTER TABLE public.ipd_admissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "ipd_staff_all" ON public.ipd_admissions;
CREATE POLICY "ipd_staff_all" ON public.ipd_admissions
  FOR ALL TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "ipd_patient_select_own" ON public.ipd_admissions;
CREATE POLICY "ipd_patient_select_own" ON public.ipd_admissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.patients p
      WHERE p.id = ipd_admissions.patient_id AND p.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "ipd_patient_insert_own" ON public.ipd_admissions;
CREATE POLICY "ipd_patient_insert_own" ON public.ipd_admissions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.patients p
      WHERE p.id = ipd_admissions.patient_id AND p.user_id = auth.uid()
    )
  );

DROP TRIGGER IF EXISTS ipd_admissions_updated_at ON public.ipd_admissions;
CREATE TRIGGER ipd_admissions_updated_at
  BEFORE UPDATE ON public.ipd_admissions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Payment Transactions table (Billing Ledger)
CREATE TABLE IF NOT EXISTS public.payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE CASCADE,
  transaction_type TEXT NOT NULL DEFAULT 'payment',
  amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'cash',
  balance_after NUMERIC(12,2) NOT NULL DEFAULT 0,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payment_transactions_patient_idx ON public.payment_transactions (patient_id);
CREATE INDEX IF NOT EXISTS payment_transactions_invoice_idx ON public.payment_transactions (invoice_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_transactions TO authenticated;
GRANT ALL ON public.payment_transactions TO service_role;
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_tx_staff_all" ON public.payment_transactions;
CREATE POLICY "payment_tx_staff_all" ON public.payment_transactions
  FOR ALL TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

DROP POLICY IF EXISTS "payment_tx_patient_select_own" ON public.payment_transactions;
CREATE POLICY "payment_tx_patient_select_own" ON public.payment_transactions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.patients p
      WHERE p.id = payment_transactions.patient_id AND p.user_id = auth.uid()
    )
  );

-- 4. Password Reset OTPs table
CREATE TABLE IF NOT EXISTS public.password_reset_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  mobile TEXT NOT NULL,
  otp TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS password_reset_otps_mobile_idx ON public.password_reset_otps (mobile);
GRANT ALL ON public.password_reset_otps TO service_role;
ALTER TABLE public.password_reset_otps ENABLE ROW LEVEL SECURITY;

-- 5. Referral & Discharge Summaries table
CREATE TABLE IF NOT EXISTS public.referral_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  summary_id TEXT NOT NULL UNIQUE,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name TEXT NOT NULL,
  summary_mode TEXT NOT NULL DEFAULT 'discharge_summary',
  status TEXT NOT NULL DEFAULT 'draft',
  draft_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.referral_summaries TO authenticated;
GRANT ALL ON public.referral_summaries TO service_role;
ALTER TABLE public.referral_summaries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "referral_summaries_staff_all" ON public.referral_summaries;
CREATE POLICY "referral_summaries_staff_all" ON public.referral_summaries
  FOR ALL TO authenticated
  USING (public.is_staff(auth.uid()))
  WITH CHECK (public.is_staff(auth.uid()));

DROP TRIGGER IF EXISTS referral_summaries_updated_at ON public.referral_summaries;
CREATE TRIGGER referral_summaries_updated_at
  BEFORE UPDATE ON public.referral_summaries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. Upgrade handle_new_user() to link mobile-first patient signups to existing patient records
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mobile TEXT;
  v_full_name TEXT;
  v_existing_patient_id UUID;
BEGIN
  v_full_name := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), NEW.email, 'Patient');
  v_mobile := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'mobile'), ''), NEW.phone);

  INSERT INTO public.profiles (id, full_name, phone)
  VALUES (NEW.id, v_full_name, v_mobile)
  ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        phone = COALESCE(EXCLUDED.phone, public.profiles.phone);

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'patient')
  ON CONFLICT (user_id, role) DO NOTHING;

  IF v_mobile IS NOT NULL AND v_mobile <> '' THEN
    SELECT id INTO v_existing_patient_id
    FROM public.patients
    WHERE regexp_replace(phone, '\D', '', 'g') LIKE '%' || right(regexp_replace(v_mobile, '\D', '', 'g'), 10)
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_existing_patient_id IS NOT NULL THEN
      UPDATE public.patients
      SET user_id = COALESCE(user_id, NEW.id),
          email = COALESCE(email, NEW.email),
          updated_at = now()
      WHERE id = v_existing_patient_id;
    ELSE
      INSERT INTO public.patients (user_id, full_name, phone, email, city, lead_source, created_by)
      VALUES (NEW.id, v_full_name, v_mobile, NEW.email, 'Daltonganj', 'Self-registered', NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END; $$;
