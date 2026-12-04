-- ============================================================================
-- RX-1: one-tap prescription templates and doctor favourites.
--
-- 1. rx_templates: reusable OPD prescriptions (diagnosis, medicines, advice,
--    tests). scope = 'system' rows are the 15 seeded common Indian OPD
--    templates (read-only through the API); scope = 'personal' rows belong to
--    one doctor (doctor_id = auth.uid()).
-- 2. rx_favourite_medicines: medicines a doctor starred, with that doctor's
--    usual dose / frequency / duration / food timing.
--
-- RLS: clinical staff (and admins) can READ templates; only doctors (and
-- admins acting as prescribers) can create / edit / delete their OWN personal
-- templates and favourites. Nobody edits the system templates through the API.
-- The seeded doses are standard adult doses and must be confirmed by the doctor.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_rx_clinical_reader(_user_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _user_id
      AND ur.role IN ('super_admin', 'owner', 'admin', 'doctor', 'nurse',
                      'radiologist', 'pathologist', 'lab_technician')
  );
$$;
REVOKE ALL ON FUNCTION public.is_rx_clinical_reader(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_rx_clinical_reader(UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_rx_prescriber(_user_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles ur
    WHERE ur.user_id = _user_id
      AND ur.role IN ('super_admin', 'owner', 'admin', 'doctor')
  );
$$;
REVOKE ALL ON FUNCTION public.is_rx_prescriber(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_rx_prescriber(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rx_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scope TEXT NOT NULL DEFAULT 'personal' CHECK (scope IN ('system', 'personal')),
  doctor_id UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  diagnosis TEXT NOT NULL DEFAULT '' CHECK (length(diagnosis) <= 500),
  -- [{ "name": "Paracetamol", "dose": "650 mg", "frequency": "1-1-1",
  --    "duration": "3 days", "food": "After food" }, ...]
  medicines JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(medicines) = 'array'),
  advice TEXT NOT NULL DEFAULT '' CHECK (length(advice) <= 2000),
  tests JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(tests) = 'array'),
  free_text TEXT NOT NULL DEFAULT '' CHECK (length(free_text) <= 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rx_templates_scope_owner CHECK (
    (scope = 'system' AND doctor_id IS NULL) OR (scope = 'personal' AND doctor_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS rx_templates_doctor_idx ON public.rx_templates (doctor_id);
-- One personal template name per doctor (case-insensitive).
CREATE UNIQUE INDEX IF NOT EXISTS rx_templates_personal_name_key
  ON public.rx_templates (doctor_id, lower(btrim(name))) WHERE scope = 'personal';

DROP TRIGGER IF EXISTS rx_templates_updated_at ON public.rx_templates;
CREATE TRIGGER rx_templates_updated_at BEFORE UPDATE ON public.rx_templates
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Ownership cannot be reassigned; personal rows always belong to the caller.
CREATE OR REPLACE FUNCTION public.rx_templates_guard()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NEW.scope = 'personal' THEN
      NEW.doctor_id := auth.uid();
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.scope = 'system' AND auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'System Rx templates are read-only' USING ERRCODE = '42501';
    END IF;
    NEW.scope := OLD.scope;
    NEW.doctor_id := OLD.doctor_id;
  END IF;
  IF TG_OP = 'DELETE' AND OLD.scope = 'system' AND auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'System Rx templates are read-only' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END; $$;
REVOKE ALL ON FUNCTION public.rx_templates_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS rx_templates_guard ON public.rx_templates;
CREATE TRIGGER rx_templates_guard BEFORE INSERT OR UPDATE OR DELETE ON public.rx_templates
  FOR EACH ROW EXECUTE FUNCTION public.rx_templates_guard();

ALTER TABLE public.rx_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rx_templates FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rx_templates TO authenticated;
GRANT ALL ON public.rx_templates TO service_role;

DROP POLICY IF EXISTS rx_templates_select ON public.rx_templates;
CREATE POLICY rx_templates_select ON public.rx_templates FOR SELECT TO authenticated
  USING (
    public.is_rx_clinical_reader(auth.uid())
    AND (scope = 'system' OR doctor_id = auth.uid())
  );
DROP POLICY IF EXISTS rx_templates_insert ON public.rx_templates;
CREATE POLICY rx_templates_insert ON public.rx_templates FOR INSERT TO authenticated
  WITH CHECK (
    scope = 'personal' AND doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid())
  );
DROP POLICY IF EXISTS rx_templates_update ON public.rx_templates;
CREATE POLICY rx_templates_update ON public.rx_templates FOR UPDATE TO authenticated
  USING (scope = 'personal' AND doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()))
  WITH CHECK (scope = 'personal' AND doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));
DROP POLICY IF EXISTS rx_templates_delete ON public.rx_templates;
CREATE POLICY rx_templates_delete ON public.rx_templates FOR DELETE TO authenticated
  USING (scope = 'personal' AND doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));

-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rx_favourite_medicines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 200),
  dose TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL DEFAULT '',
  duration TEXT NOT NULL DEFAULT '',
  food TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS rx_favourite_medicines_doctor_name_key
  ON public.rx_favourite_medicines (doctor_id, lower(btrim(name)), lower(btrim(dose)));

CREATE OR REPLACE FUNCTION public.rx_favourites_guard()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.doctor_id := CASE WHEN TG_OP = 'INSERT' THEN auth.uid() ELSE OLD.doctor_id END;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.rx_favourites_guard() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS rx_favourite_medicines_guard ON public.rx_favourite_medicines;
CREATE TRIGGER rx_favourite_medicines_guard
  BEFORE INSERT OR UPDATE ON public.rx_favourite_medicines
  FOR EACH ROW EXECUTE FUNCTION public.rx_favourites_guard();

ALTER TABLE public.rx_favourite_medicines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rx_favourite_medicines FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rx_favourite_medicines TO authenticated;
GRANT ALL ON public.rx_favourite_medicines TO service_role;

DROP POLICY IF EXISTS rx_favourites_select ON public.rx_favourite_medicines;
CREATE POLICY rx_favourites_select ON public.rx_favourite_medicines FOR SELECT TO authenticated
  USING (doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));
DROP POLICY IF EXISTS rx_favourites_insert ON public.rx_favourite_medicines;
CREATE POLICY rx_favourites_insert ON public.rx_favourite_medicines FOR INSERT TO authenticated
  WITH CHECK (doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));
DROP POLICY IF EXISTS rx_favourites_update ON public.rx_favourite_medicines;
CREATE POLICY rx_favourites_update ON public.rx_favourite_medicines FOR UPDATE TO authenticated
  USING (doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()))
  WITH CHECK (doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));
DROP POLICY IF EXISTS rx_favourites_delete ON public.rx_favourite_medicines;
CREATE POLICY rx_favourites_delete ON public.rx_favourite_medicines FOR DELETE TO authenticated
  USING (doctor_id = auth.uid() AND public.is_rx_prescriber(auth.uid()));

-- ---------------------------------------------------------------------------
-- Seed: 15 common Indian OPD templates (standard adult doses — the doctor must
-- confirm every dose). Keep in sync with SYSTEM_RX_TEMPLATES in
-- src/lib/rx-templates.ts (offline twin; checked by a Vitest test).
-- RX_SEED:BEGIN
INSERT INTO public.rx_templates (id, scope, doctor_id, name, diagnosis, medicines, advice, tests) VALUES
('b4000000-0000-4000-8000-000000000001', 'system', NULL, 'Fever / viral', 'Acute viral fever',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"1-1-1","duration":"3 days","food":"After food"}]'::jsonb,
 'Plenty of oral fluids and rest. Tepid sponging if fever is high. Review if fever persists beyond 3 days.',
 '["Complete Blood Count (CBC)"]'::jsonb),
('b4000000-0000-4000-8000-000000000002', 'system', NULL, 'URTI (cold / sore throat)', 'Upper respiratory tract infection (URTI)',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"SOS","duration":"3 days","food":"After food"},{"name":"Cetirizine","dose":"10 mg","frequency":"0-0-1","duration":"5 days","food":"After food"}]'::jsonb,
 'Steam inhalation, warm saline gargles and warm fluids. Most URTIs are viral: antibiotics are not needed.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000003', 'system', NULL, 'Acute gastroenteritis', 'Acute gastroenteritis',
 '[{"name":"ORS (oral rehydration solution)","dose":"1 sachet in 1 litre water","frequency":"SOS","duration":"3 days","food":""},{"name":"Ondansetron","dose":"4 mg","frequency":"SOS","duration":"3 days","food":"Before food"}]'::jsonb,
 'ORS after every loose stool. Bland diet (rice, banana, khichdi). Return if blood in stool, persistent vomiting or signs of dehydration.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000004', 'system', NULL, 'Hypertension follow-up', 'Hypertension - follow-up',
 '[{"name":"Amlodipine","dose":"5 mg","frequency":"1-0-0","duration":"30 days","food":"After food"}]'::jsonb,
 'Low-salt diet, regular exercise. Check BP at home and bring the record. Continue medicines unless advised otherwise.',
 '["Kidney Function Test (KFT/RFT)"]'::jsonb),
('b4000000-0000-4000-8000-000000000005', 'system', NULL, 'Type 2 diabetes follow-up', 'Type 2 diabetes mellitus - follow-up',
 '[{"name":"Metformin","dose":"500 mg","frequency":"1-0-1","duration":"30 days","food":"After food"}]'::jsonb,
 'Diabetic diet, 30 minutes of walking daily. Monitor blood sugar and bring the readings.',
 '["Blood Sugar"]'::jsonb),
('b4000000-0000-4000-8000-000000000006', 'system', NULL, 'Acidity / GERD', 'Acid peptic disease / GERD',
 '[{"name":"Pantoprazole","dose":"40 mg","frequency":"1-0-0","duration":"14 days","food":"Before food"}]'::jsonb,
 'Avoid spicy and oily food, late-night tea or coffee. Do not lie down soon after meals. Small, frequent meals.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000007', 'system', NULL, 'UTI', 'Urinary tract infection (UTI)',
 '[{"name":"Nitrofurantoin","dose":"100 mg","frequency":"1-0-1","duration":"5 days","food":"After food"}]'::jsonb,
 'Drink plenty of water. Complete the full course.',
 '["Urine Routine & Microscopy"]'::jsonb),
('b4000000-0000-4000-8000-000000000008', 'system', NULL, 'Migraine', 'Migraine',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"SOS","duration":"3 days","food":"After food"},{"name":"Domperidone","dose":"10 mg","frequency":"SOS","duration":"3 days","food":"Before food"}]'::jsonb,
 'Rest in a dark, quiet room. Avoid known triggers (skipped meals, lack of sleep). Review if the headache is sudden, very severe or with weakness.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000009', 'system', NULL, 'Allergic rhinitis', 'Allergic rhinitis',
 '[{"name":"Cetirizine","dose":"10 mg","frequency":"0-0-1","duration":"7 days","food":"After food"},{"name":"Saline nasal spray","dose":"2 sprays each nostril","frequency":"1-0-1","duration":"7 days","food":""}]'::jsonb,
 'Avoid dust, smoke and known allergens.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000010', 'system', NULL, 'Back pain', 'Mechanical low back pain',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"1-1-1","duration":"5 days","food":"After food"}]'::jsonb,
 'Hot fomentation, avoid heavy lifting, stay gently active. Review if pain radiates with weakness or bladder/bowel change.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000011', 'system', NULL, 'Typhoid (suspected)', 'Suspected enteric (typhoid) fever',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"1-1-1","duration":"3 days","food":"After food"}]'::jsonb,
 'Boiled or safe drinking water, light diet. Start antibiotics only after the doctor confirms the diagnosis from reports.',
 '["Widal Test","Complete Blood Count (CBC)"]'::jsonb),
('b4000000-0000-4000-8000-000000000012', 'system', NULL, 'Dengue (suspected) - no NSAIDs', 'Suspected dengue fever',
 '[{"name":"Paracetamol","dose":"650 mg","frequency":"SOS","duration":"3 days","food":"After food"}]'::jsonb,
 'DO NOT take NSAIDs (ibuprofen, diclofenac, aspirin). Plenty of oral fluids. Go to hospital immediately for warning signs: persistent vomiting, severe abdominal pain, bleeding, drowsiness.',
 '["Complete Blood Count (CBC)","Serology / Immunology"]'::jsonb),
('b4000000-0000-4000-8000-000000000013', 'system', NULL, 'Anaemia', 'Anaemia',
 '[{"name":"Ferrous sulphate + folic acid","dose":"100 mg elemental iron","frequency":"1-0-0","duration":"30 days","food":"After food"}]'::jsonb,
 'Iron-rich diet (green leafy vegetables, jaggery, dates). Avoid tea or coffee around the iron dose.',
 '["Complete Blood Count (CBC)"]'::jsonb),
('b4000000-0000-4000-8000-000000000014', 'system', NULL, 'Skin fungal infection', 'Tinea (fungal skin infection)',
 '[{"name":"Clotrimazole cream","dose":"1%","frequency":"1-0-1","duration":"14 days","food":""}]'::jsonb,
 'Apply to the affected area and 2 cm around it. Keep the area clean and dry. Continue for 1 week after the rash clears. Do not share towels or clothes.',
 '[]'::jsonb),
('b4000000-0000-4000-8000-000000000015', 'system', NULL, 'Cough', 'Acute cough',
 '[{"name":"Ambroxol + levosalbutamol + guaiphenesin syrup","dose":"10 ml","frequency":"1-1-1","duration":"5 days","food":"After food"}]'::jsonb,
 'Warm fluids and steam inhalation. Review if cough lasts more than 2 weeks, or with breathlessness, fever or blood in sputum.',
 '[]'::jsonb)
ON CONFLICT (id) DO NOTHING;
-- RX_SEED:END
