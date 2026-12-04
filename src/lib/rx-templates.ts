// RX-1: one-tap prescription templates, quick-pick medicines and favourites.
//
// The OPD prescription is still stored as TEXT in appointments.prescription
// (print, pharmacy matching and old records keep working). Structured medicine
// rows are written in one canonical line format that this module can parse
// back, so "Last Rx: repeat" and "Save as my template" restore editable rows.
// Lines that do not match the format (old free-text prescriptions) are kept
// verbatim as free text.

export type RxMedicine = {
  name: string;
  dose: string;
  frequency: string;
  duration: string;
  food: string;
};

export type RxTemplateScope = "system" | "personal";

export type RxTemplate = {
  id: string;
  scope: RxTemplateScope;
  doctor_id: string | null;
  name: string;
  diagnosis: string;
  medicines: RxMedicine[];
  advice: string;
  tests: string[];
  free_text: string;
};

export type RxDraft = {
  diagnosis: string;
  medicines: RxMedicine[];
  advice: string;
  tests: string[];
  freeText: string;
};

export const RX_FREQUENCIES = ["1-0-1", "1-1-1", "0-0-1", "SOS"] as const;
export const RX_DURATIONS = ["3 days", "5 days", "7 days", "14 days", "30 days"] as const;
export const RX_FOOD_TIMINGS = ["Before food", "After food"] as const;

export const RX_DOSE_NOTE =
  "Template doses are standard adult doses. The doctor must confirm every dose, duration and food timing before saving.";

const SEP = " — ";

export function emptyMedicine(name = "", dose = ""): RxMedicine {
  return { name, dose, frequency: "", duration: "", food: "" };
}

export function emptyDraft(): RxDraft {
  return { diagnosis: "", medicines: [], advice: "", tests: [], freeText: "" };
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Normalises a medicines value read from JSONB / the offline store. */
export function normalizeMedicines(value: unknown): RxMedicine[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object")
    .map((m) => ({
      name: clean(m["name"]),
      dose: clean(m["dose"]),
      frequency: clean(m["frequency"]),
      duration: clean(m["duration"]),
      food: clean(m["food"]),
    }))
    .filter((m) => m.name.length > 0);
}

export function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(clean).filter((s) => s.length > 0);
}

export function normalizeTemplateRow(row: Record<string, unknown>): RxTemplate {
  return {
    id: String(row["id"] ?? ""),
    scope: row["scope"] === "system" ? "system" : "personal",
    doctor_id: row["doctor_id"] == null ? null : String(row["doctor_id"]),
    name: clean(row["name"]),
    diagnosis: clean(row["diagnosis"]),
    medicines: normalizeMedicines(row["medicines"]),
    advice: clean(row["advice"]),
    tests: normalizeStringList(row["tests"]),
    free_text: clean(row["free_text"]),
  };
}

/** Display label (chips, favourites): "Paracetamol 650 mg". */
export function medicineLabel(m: Pick<RxMedicine, "name" | "dose">): string {
  return [m.name.trim(), m.dose.trim()].filter(Boolean).join(" ");
}

/** Label inside a prescription line: "ORS (oral rehydration solution) · 1 sachet in 1 litre water". */
function lineLabel(m: Pick<RxMedicine, "name" | "dose">): string {
  return [m.name.trim(), m.dose.trim()].filter(Boolean).join(NAME_DOSE_SEP);
}

/** One prescription line, e.g. "1. Paracetamol · 650 mg — 1-1-1 — After food — 3 days". */
export function formatMedicineLine(m: RxMedicine, index: number): string {
  const tail = [m.frequency, m.food, m.duration].map((s) => s.trim()).filter(Boolean);
  return `${index + 1}. ${lineLabel(m)}${tail.length ? SEP + tail.join(SEP) : ""}`;
}

/** Serialises the structured draft into the appointments.prescription text. */
export function formatPrescriptionText(draft: Omit<RxDraft, "diagnosis">): string {
  const lines = draft.medicines
    .filter((m) => m.name.trim().length > 0)
    .map((m, i) => formatMedicineLine(m, i));
  const advice = draft.advice.trim();
  const tests = draft.tests.map((t) => t.trim()).filter(Boolean);
  const free = draft.freeText.trim();
  const sections: string[] = [];
  if (lines.length) sections.push(lines.join("\n"));
  if (advice) sections.push(`Advice: ${advice}`);
  if (tests.length) sections.push(`Tests advised: ${tests.join(", ")}`);
  if (free) sections.push(free);
  return sections.join("\n\n");
}

const LINE_RE = /^\s*\d+\.\s+(.+)$/;

function isFrequency(s: string): boolean {
  return (
    (RX_FREQUENCIES as readonly string[]).includes(s) || /^\d-\d-\d$/.test(s) || /^sos$/i.test(s)
  );
}
function isFood(s: string): boolean {
  return /^(before|after|with) food$/i.test(s) || /^empty stomach$/i.test(s);
}
function isDuration(s: string): boolean {
  return /^\d+\s*(day|days|week|weeks|month|months)$/i.test(s);
}

const NAME_DOSE_SEP = " · ";

export function splitLabel(label: string): { name: string; dose: string } {
  // Preferred: explicit separator written by formatMedicineLine.
  const explicit = label.indexOf(NAME_DOSE_SEP);
  if (explicit > 0) {
    return {
      name: label.slice(0, explicit).trim(),
      dose: label.slice(explicit + NAME_DOSE_SEP.length).trim(),
    };
  }
  // Legacy lines without the separator: "Paracetamol 650 mg" -> dose "650 mg".
  const m = /^(.*?\S)\s+(\d[\d.]*\s*(?:mg|mcg|g|ml|iu|%)\b.*)$/i.exec(label);
  if (m) return { name: m[1]!.trim(), dose: m[2]!.trim() };
  return { name: label.trim(), dose: "" };
}

/** Parses prescription text back into structured rows + leftover free text. */
export function parsePrescriptionText(text: string | null | undefined): {
  medicines: RxMedicine[];
  advice: string;
  tests: string[];
  freeText: string;
} {
  const medicines: RxMedicine[] = [];
  const free: string[] = [];
  let advice = "";
  let tests: string[] = [];
  for (const rawLine of String(text ?? "").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^advice:\s*/i.test(line)) {
      advice = line.replace(/^advice:\s*/i, "").trim();
      continue;
    }
    if (/^tests advised:\s*/i.test(line)) {
      tests = line
        .replace(/^tests advised:\s*/i, "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      continue;
    }
    const m = LINE_RE.exec(line);
    if (m) {
      const parts = m[1]!.split(SEP).map((p) => p.trim());
      const med: RxMedicine = {
        ...splitLabel(parts[0] ?? ""),
        frequency: "",
        duration: "",
        food: "",
      };
      let parsedAll = true;
      for (const part of parts.slice(1)) {
        if (!med.frequency && isFrequency(part))
          med.frequency = part.toUpperCase() === "SOS" ? "SOS" : part;
        else if (!med.food && isFood(part)) med.food = part;
        else if (!med.duration && isDuration(part)) med.duration = part;
        else parsedAll = false;
      }
      if (parsedAll && med.name) {
        medicines.push(med);
        continue;
      }
    }
    free.push(rawLine.trimEnd());
  }
  return { medicines, advice, tests, freeText: free.join("\n") };
}

/** Builds the editable draft when the consultation dialog opens. */
export function draftFromSaved(diagnosis: string | null, prescription: string | null): RxDraft {
  const parsed = parsePrescriptionText(prescription);
  return { diagnosis: (diagnosis ?? "").trim(), ...parsed };
}

/** Applies a template: fills diagnosis, medicines, advice, tests (all editable). */
export function applyTemplate(draft: RxDraft, template: RxTemplate): RxDraft {
  return {
    diagnosis: template.diagnosis || draft.diagnosis,
    medicines: template.medicines.map((m) => ({ ...m })),
    advice: template.advice,
    tests: [...template.tests],
    freeText: template.free_text || draft.freeText,
  };
}

export type PreviousRx = {
  appointmentId: string;
  scheduledAt: string;
  diagnosis: string | null;
  prescription: string;
};

type AppointmentLike = {
  id: string;
  patient_id: string;
  scheduled_at: string;
  diagnosis?: string | null;
  prescription?: string | null;
};

/** The most recent earlier prescription of this patient (not the open visit). */
export function findLastRxForPatient(
  appointments: ReadonlyArray<AppointmentLike>,
  patientId: string,
  currentAppointmentId: string,
): PreviousRx | null {
  const candidates = appointments
    .filter(
      (a) =>
        a.patient_id === patientId &&
        a.id !== currentAppointmentId &&
        typeof a.prescription === "string" &&
        a.prescription.trim().length > 0,
    )
    .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));
  const last = candidates[0];
  if (!last) return null;
  return {
    appointmentId: last.id,
    scheduledAt: last.scheduled_at,
    diagnosis: last.diagnosis ?? null,
    prescription: last.prescription ?? "",
  };
}

export function repeatLastRx(draft: RxDraft, last: PreviousRx): RxDraft {
  const parsed = parsePrescriptionText(last.prescription);
  return {
    diagnosis: draft.diagnosis || (last.diagnosis ?? ""),
    medicines: parsed.medicines,
    advice: parsed.advice,
    tests: parsed.tests,
    freeText: parsed.freeText,
  };
}

export function sameMedicine(
  a: Pick<RxMedicine, "name" | "dose">,
  b: Pick<RxMedicine, "name" | "dose">,
): boolean {
  return (
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    a.dose.trim().toLowerCase() === b.dose.trim().toLowerCase()
  );
}

/** Common generic OPD medicines for the quick-pick search. */
export const RX_MEDICINE_CATALOG: ReadonlyArray<{ name: string; dose: string }> = [
  { name: "Paracetamol", dose: "650 mg" },
  { name: "Paracetamol", dose: "500 mg" },
  { name: "Cetirizine", dose: "10 mg" },
  { name: "Levocetirizine", dose: "5 mg" },
  { name: "Montelukast + levocetirizine", dose: "10 mg + 5 mg" },
  { name: "Pantoprazole", dose: "40 mg" },
  { name: "Omeprazole", dose: "20 mg" },
  { name: "Rabeprazole + domperidone", dose: "20 mg + 30 mg" },
  { name: "Ondansetron", dose: "4 mg" },
  { name: "Domperidone", dose: "10 mg" },
  { name: "ORS (oral rehydration solution)", dose: "1 sachet in 1 litre water" },
  { name: "Dicyclomine", dose: "20 mg" },
  { name: "Amoxicillin", dose: "500 mg" },
  { name: "Amoxicillin + clavulanic acid", dose: "625 mg" },
  { name: "Azithromycin", dose: "500 mg" },
  { name: "Cefixime", dose: "200 mg" },
  { name: "Nitrofurantoin", dose: "100 mg" },
  { name: "Ofloxacin + ornidazole", dose: "200 mg + 500 mg" },
  { name: "Amlodipine", dose: "5 mg" },
  { name: "Telmisartan", dose: "40 mg" },
  { name: "Metformin", dose: "500 mg" },
  { name: "Glimepiride", dose: "1 mg" },
  { name: "Atorvastatin", dose: "10 mg" },
  { name: "Ibuprofen", dose: "400 mg" },
  { name: "Diclofenac", dose: "50 mg" },
  { name: "Aceclofenac + paracetamol", dose: "100 mg + 325 mg" },
  { name: "Ferrous sulphate + folic acid", dose: "100 mg elemental iron" },
  { name: "Calcium + vitamin D3", dose: "500 mg + 250 IU" },
  { name: "Vitamin B-complex", dose: "1 tab" },
  { name: "Albendazole", dose: "400 mg" },
  { name: "Clotrimazole cream", dose: "1%" },
  { name: "Saline nasal spray", dose: "2 sprays each nostril" },
  { name: "Ambroxol + levosalbutamol + guaiphenesin syrup", dose: "10 ml" },
  { name: "Dextromethorphan syrup", dose: "10 ml" },
  { name: "Betahistine", dose: "16 mg" },
  { name: "Thyroxine", dose: "50 mcg" },
];

export const NSAID_NAMES = [
  "ibuprofen",
  "diclofenac",
  "aceclofenac",
  "aspirin",
  "naproxen",
  "ketorolac",
  "etoricoxib",
];

export function containsNsaid(medicines: ReadonlyArray<Pick<RxMedicine, "name">>): boolean {
  return medicines.some((m) => NSAID_NAMES.some((n) => m.name.toLowerCase().includes(n)));
}

export function isDengueContext(diagnosis: string, templateName?: string): boolean {
  return /dengue/i.test(diagnosis) || /dengue/i.test(templateName ?? "");
}

// RX_SEED:BEGIN (keep identical to supabase/migrations/20261204100000_rx_templates_and_favourites.sql)
type SeedTemplate = Omit<RxTemplate, "scope" | "doctor_id" | "free_text">;

export const SYSTEM_RX_TEMPLATES: ReadonlyArray<SeedTemplate> = [
  {
    id: "b4000000-0000-4000-8000-000000000001",
    name: "Fever / viral",
    diagnosis: "Acute viral fever",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "1-1-1",
        duration: "3 days",
        food: "After food",
      },
    ],
    advice:
      "Plenty of oral fluids and rest. Tepid sponging if fever is high. Review if fever persists beyond 3 days.",
    tests: ["Complete Blood Count (CBC)"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000002",
    name: "URTI (cold / sore throat)",
    diagnosis: "Upper respiratory tract infection (URTI)",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "SOS",
        duration: "3 days",
        food: "After food",
      },
      {
        name: "Cetirizine",
        dose: "10 mg",
        frequency: "0-0-1",
        duration: "5 days",
        food: "After food",
      },
    ],
    advice:
      "Steam inhalation, warm saline gargles and warm fluids. Most URTIs are viral: antibiotics are not needed.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000003",
    name: "Acute gastroenteritis",
    diagnosis: "Acute gastroenteritis",
    medicines: [
      {
        name: "ORS (oral rehydration solution)",
        dose: "1 sachet in 1 litre water",
        frequency: "SOS",
        duration: "3 days",
        food: "",
      },
      {
        name: "Ondansetron",
        dose: "4 mg",
        frequency: "SOS",
        duration: "3 days",
        food: "Before food",
      },
    ],
    advice:
      "ORS after every loose stool. Bland diet (rice, banana, khichdi). Return if blood in stool, persistent vomiting or signs of dehydration.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000004",
    name: "Hypertension follow-up",
    diagnosis: "Hypertension - follow-up",
    medicines: [
      {
        name: "Amlodipine",
        dose: "5 mg",
        frequency: "1-0-0",
        duration: "30 days",
        food: "After food",
      },
    ],
    advice:
      "Low-salt diet, regular exercise. Check BP at home and bring the record. Continue medicines unless advised otherwise.",
    tests: ["Kidney Function Test (KFT/RFT)"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000005",
    name: "Type 2 diabetes follow-up",
    diagnosis: "Type 2 diabetes mellitus - follow-up",
    medicines: [
      {
        name: "Metformin",
        dose: "500 mg",
        frequency: "1-0-1",
        duration: "30 days",
        food: "After food",
      },
    ],
    advice:
      "Diabetic diet, 30 minutes of walking daily. Monitor blood sugar and bring the readings.",
    tests: ["Blood Sugar"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000006",
    name: "Acidity / GERD",
    diagnosis: "Acid peptic disease / GERD",
    medicines: [
      {
        name: "Pantoprazole",
        dose: "40 mg",
        frequency: "1-0-0",
        duration: "14 days",
        food: "Before food",
      },
    ],
    advice:
      "Avoid spicy and oily food, late-night tea or coffee. Do not lie down soon after meals. Small, frequent meals.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000007",
    name: "UTI",
    diagnosis: "Urinary tract infection (UTI)",
    medicines: [
      {
        name: "Nitrofurantoin",
        dose: "100 mg",
        frequency: "1-0-1",
        duration: "5 days",
        food: "After food",
      },
    ],
    advice: "Drink plenty of water. Complete the full course.",
    tests: ["Urine Routine & Microscopy"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000008",
    name: "Migraine",
    diagnosis: "Migraine",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "SOS",
        duration: "3 days",
        food: "After food",
      },
      {
        name: "Domperidone",
        dose: "10 mg",
        frequency: "SOS",
        duration: "3 days",
        food: "Before food",
      },
    ],
    advice:
      "Rest in a dark, quiet room. Avoid known triggers (skipped meals, lack of sleep). Review if the headache is sudden, very severe or with weakness.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000009",
    name: "Allergic rhinitis",
    diagnosis: "Allergic rhinitis",
    medicines: [
      {
        name: "Cetirizine",
        dose: "10 mg",
        frequency: "0-0-1",
        duration: "7 days",
        food: "After food",
      },
      {
        name: "Saline nasal spray",
        dose: "2 sprays each nostril",
        frequency: "1-0-1",
        duration: "7 days",
        food: "",
      },
    ],
    advice: "Avoid dust, smoke and known allergens.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000010",
    name: "Back pain",
    diagnosis: "Mechanical low back pain",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "1-1-1",
        duration: "5 days",
        food: "After food",
      },
    ],
    advice:
      "Hot fomentation, avoid heavy lifting, stay gently active. Review if pain radiates with weakness or bladder/bowel change.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000011",
    name: "Typhoid (suspected)",
    diagnosis: "Suspected enteric (typhoid) fever",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "1-1-1",
        duration: "3 days",
        food: "After food",
      },
    ],
    advice:
      "Boiled or safe drinking water, light diet. Start antibiotics only after the doctor confirms the diagnosis from reports.",
    tests: ["Widal Test", "Complete Blood Count (CBC)"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000012",
    name: "Dengue (suspected) - no NSAIDs",
    diagnosis: "Suspected dengue fever",
    medicines: [
      {
        name: "Paracetamol",
        dose: "650 mg",
        frequency: "SOS",
        duration: "3 days",
        food: "After food",
      },
    ],
    advice:
      "DO NOT take NSAIDs (ibuprofen, diclofenac, aspirin). Plenty of oral fluids. Go to hospital immediately for warning signs: persistent vomiting, severe abdominal pain, bleeding, drowsiness.",
    tests: ["Complete Blood Count (CBC)", "Serology / Immunology"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000013",
    name: "Anaemia",
    diagnosis: "Anaemia",
    medicines: [
      {
        name: "Ferrous sulphate + folic acid",
        dose: "100 mg elemental iron",
        frequency: "1-0-0",
        duration: "30 days",
        food: "After food",
      },
    ],
    advice:
      "Iron-rich diet (green leafy vegetables, jaggery, dates). Avoid tea or coffee around the iron dose.",
    tests: ["Complete Blood Count (CBC)"],
  },
  {
    id: "b4000000-0000-4000-8000-000000000014",
    name: "Skin fungal infection",
    diagnosis: "Tinea (fungal skin infection)",
    medicines: [
      { name: "Clotrimazole cream", dose: "1%", frequency: "1-0-1", duration: "14 days", food: "" },
    ],
    advice:
      "Apply to the affected area and 2 cm around it. Keep the area clean and dry. Continue for 1 week after the rash clears. Do not share towels or clothes.",
    tests: [],
  },
  {
    id: "b4000000-0000-4000-8000-000000000015",
    name: "Cough",
    diagnosis: "Acute cough",
    medicines: [
      {
        name: "Ambroxol + levosalbutamol + guaiphenesin syrup",
        dose: "10 ml",
        frequency: "1-1-1",
        duration: "5 days",
        food: "After food",
      },
    ],
    advice:
      "Warm fluids and steam inhalation. Review if cough lasts more than 2 weeks, or with breathlessness, fever or blood in sputum.",
    tests: [],
  },
];
// RX_SEED:END

/** System templates as offline-store rows (twin of the SQL seed). */
export function systemRxTemplateRows(now = "2026-12-04T00:00:00.000Z"): Record<string, unknown>[] {
  return SYSTEM_RX_TEMPLATES.map((t) => ({
    id: t.id,
    scope: "system",
    doctor_id: null,
    name: t.name,
    diagnosis: t.diagnosis,
    medicines: t.medicines.map((m) => ({ ...m })),
    advice: t.advice,
    tests: [...t.tests],
    free_text: "",
    created_at: now,
    updated_at: now,
  }));
}
