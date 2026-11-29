import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  FollowUpPreset,
  InvestigationParameter,
  InvestigationRecord,
  MedicationRow,
  ReferralDraft,
} from "@/features/referral-summary/types";

export const DEFAULT_REFERRAL_DOCTOR_NAME =
  "DR SUSHIL KR PANDEY MBBS, MS, DNB(GENERAL SURGERY) REG.NO. JMC/2257";

function createId() {
  // Avoid non-deterministic ID generation during SSR to prevent hydration mismatches.
  if (typeof window === "undefined") return "";
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `row-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export const EMPTY_MEDICATION_ROW: MedicationRow = {
  id: "empty-medication-row",
  medicineName: "",
  medicineType: "TAB",
  strength: "",
  dose: "",
  morning: false,
  afternoon: true,
  night: false,
  tds: false,
  hs: false,
  sos: false,
  foodTiming: "none",
  durationDays: 0,
  specialInstruction: "",
};

export const createEmptyDraft = (): ReferralDraft => ({
  patientId: "",
  templateId: "",
  summaryMode: "discharge_summary",
  activeSummaryId: "",
  admissionId: "",
  ward: "",
  bedNumber: "",
  admissionDate: "",
  dischargeDate: "",
  doctorName: DEFAULT_REFERRAL_DOCTOR_NAME,
  doctors: [],
  chiefComplaints: [],
  patientHistory: "",
  allergies: "",
  diagnosis: [],
  treatmentGiven: [],
  investigations: [],
  surgicalProcedures: [],
  dietAdvice: [],
  dos: [],
  donts: [],
  emergencyWarnings: [],
  doctorNotes: "",
  referralReason: "",
  referredHospital: "",
  referredDepartment: "",
  referredDoctor: "",
  urgency: "routine",
  transferMode: "Ambulance",
  referralSummary: "",
  dischargedToHome: false,
  dischargedWithoutConsent: false,
  patientConditionDuringDischarge: "",
  provisionalDiagnosisText: "",
  followUpDays: 7,
  customFollowUpDays: 0,
  medication: [{ ...EMPTY_MEDICATION_ROW }],
  savedMedicationEntries: [],
  // Leave empty so server/client render the same initial value; client will populate when saving.
  updatedAt: "",
});

const STORAGE_NAMESPACE = "bhagwati:referral-draft";

const VALID_FOLLOW_UP_DAYS = new Set<number>([0, 3, 5, 7, 10, 15, 30]);
const VALID_MEDICINE_TYPES = new Set<NonNullable<MedicationRow["medicineType"]>>([
  "TAB",
  "CAPSULE",
  "SYP",
  "INJ",
  "IV",
  "FLUID",
  "OINTMENT",
  "OIL",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function coerceString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return fallback;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function normalizeFollowUpDays(value: unknown): FollowUpPreset | 0 {
  if (value === undefined) return 7;
  if (typeof value === "number" && Number.isInteger(value) && VALID_FOLLOW_UP_DAYS.has(value)) {
    return value as FollowUpPreset | 0;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isInteger(parsed) && VALID_FOLLOW_UP_DAYS.has(parsed)) {
      return parsed as FollowUpPreset | 0;
    }
  }
  return 0;
}

function normalizeCustomFollowUpDays(value: unknown): number {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return 0;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => coerceString(item)).filter((item) => item.length > 0)
    : [];
}

function normalizeFoodTiming(foodTiming: unknown): MedicationRow["foodTiming"] {
  if (foodTiming === "before_food") return "empty_stomach";
  if (foodTiming === "after_food") return "after_meal";
  if (foodTiming === "sos") return "none";
  if (
    foodTiming === "none" ||
    foodTiming === "empty_stomach" ||
    foodTiming === "after_meal" ||
    foodTiming === "before_breakfast" ||
    foodTiming === "after_breakfast" ||
    foodTiming === "after_lunch" ||
    foodTiming === "after_lunch_2"
  ) {
    return foodTiming;
  }
  return "none";
}

function normalizeMedicationList(items: unknown, ensureOneRow: boolean): MedicationRow[] {
  if (Array.isArray(items) && items.length > 0) {
    const normalizedRows = items
      .map((item) => asRecord(item))
      .filter((record): record is Record<string, unknown> => record !== null)
      .map((rawRecord) => {
        const rawFoodTiming = rawRecord["foodTiming"];
        const rawMedicineType = coerceString(rawRecord["medicineType"]);
        const medicineType: NonNullable<MedicationRow["medicineType"]> = VALID_MEDICINE_TYPES.has(
          rawMedicineType as NonNullable<MedicationRow["medicineType"]>,
        )
          ? (rawMedicineType as NonNullable<MedicationRow["medicineType"]>)
          : "TAB";
        const rawDuration = Number(rawRecord["durationDays"]);
        const durationDays = Number.isFinite(rawDuration) && rawDuration >= 0 ? rawDuration : 0;

        return {
          ...EMPTY_MEDICATION_ROW,
          id: coerceString(rawRecord["id"]).trim() || createId(),
          medicineName: coerceString(rawRecord["medicineName"]),
          medicineType,
          strength: coerceString(rawRecord["strength"]),
          dose: coerceString(rawRecord["dose"]),
          morning: Boolean(rawRecord["morning"]),
          afternoon: Boolean(rawRecord["afternoon"]),
          night: Boolean(rawRecord["night"]),
          durationDays,
          specialInstruction: coerceString(rawRecord["specialInstruction"]),
          foodTiming: normalizeFoodTiming(rawFoodTiming),
          tds: Boolean(rawRecord["tds"]),
          hs: Boolean(rawRecord["hs"]),
          sos: rawFoodTiming === "sos" ? true : Boolean(rawRecord["sos"]),
        };
      });

    if (normalizedRows.length > 0) {
      return normalizedRows;
    }
  }
  return ensureOneRow ? [{ ...EMPTY_MEDICATION_ROW, id: createId() }] : [];
}

export function normalizeReferralDraft(
  raw: Partial<ReferralDraft> | Record<string, unknown> | null | undefined,
  overrides?: Partial<ReferralDraft>,
): ReferralDraft {
  const baseInput = asRecord(raw) ?? {};
  const overrideInput = asRecord(overrides) ?? {};
  const parsed: Record<string, unknown> = {
    ...baseInput,
    ...overrideInput,
  };

  const legacyInvestigationSummary = parsed["investigationSummary"];
  const migratedInvestigations: InvestigationRecord[] = Array.isArray(legacyInvestigationSummary)
    ? legacyInvestigationSummary
        .map((item) => coerceString(item).trim())
        .filter(Boolean)
        .map((testName) => ({
          id: createId(),
          testId: testName.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
          testName,
          reportAttached: false,
          parameters: [],
        }))
    : [];

  const normalizedInvestigations: InvestigationRecord[] = Array.isArray(parsed["investigations"])
    ? parsed["investigations"]
        .map((rawEntry) => asRecord(rawEntry))
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .map((entry) => {
          const rawParams = Array.isArray(entry["parameters"]) ? entry["parameters"] : [];
          const parameters: InvestigationParameter[] = rawParams
            .map((rawParam) => asRecord(rawParam))
            .filter((param): param is Record<string, unknown> => param !== null)
            .map((param) => {
              const unit = coerceString(param["unit"]);
              const normalRange = coerceString(param["normalRange"]);
              return {
                id: coerceString(param["id"]).trim() || createId(),
                name: coerceString(param["name"], "Result"),
                ...(unit ? { unit } : {}),
                ...(normalRange ? { normalRange } : {}),
                result: coerceString(param["result"]),
              };
            });
          return {
            id: coerceString(entry["id"]).trim() || createId(),
            testId: coerceString(entry["testId"]),
            testName: coerceString(entry["testName"]),
            reportAttached: Boolean(entry["reportAttached"]),
            parameters,
          };
        })
    : migratedInvestigations;

  const rawDoctorName = coerceString(parsed["doctorName"], DEFAULT_REFERRAL_DOCTOR_NAME);
  const doctorNamePrefix = rawDoctorName.split(", CONSULTANT")[0] ?? DEFAULT_REFERRAL_DOCTOR_NAME;
  const empty = createEmptyDraft();

  return {
    ...empty,
    patientId: coerceString(parsed["patientId"]),
    templateId: coerceString(parsed["templateId"]),
    summaryMode:
      parsed["summaryMode"] === "referral_summary" || parsed["summaryMode"] === "discharge_summary"
        ? parsed["summaryMode"]
        : "discharge_summary",
    activeSummaryId: coerceString(parsed["activeSummaryId"]).trim(),
    admissionId: coerceString(parsed["admissionId"]),
    ward: coerceString(parsed["ward"]),
    bedNumber: coerceString(parsed["bedNumber"]),
    admissionDate: coerceString(parsed["admissionDate"]),
    dischargeDate: coerceString(parsed["dischargeDate"]),
    doctorName: doctorNamePrefix,
    doctors: Array.isArray(parsed["doctors"])
      ? parsed["doctors"]
          .map((rawDoc) => asRecord(rawDoc))
          .filter((doc): doc is Record<string, unknown> => doc !== null)
          .map((doc) => ({
            id: coerceString(doc["id"]).trim(),
            name: coerceString(doc["name"]).trim(),
            degree: coerceString(doc["degree"]),
            speciality: coerceString(doc["speciality"]),
            details: coerceString(doc["details"]),
          }))
          .filter((doctor) => Boolean(doctor.id && doctor.name))
          .map((doctor) => {
            const isDefaultDoctor = doctor.name.toUpperCase().includes("SUSHIL KR PANDEY");
            return isDefaultDoctor
              ? {
                  id: "default-sushil-kr-pandey",
                  name: DEFAULT_REFERRAL_DOCTOR_NAME,
                  degree: "",
                  speciality: "GENERAL SURGERY",
                  details: "",
                }
              : {
                  id: doctor.id,
                  name: doctor.name,
                  degree: doctor.degree,
                  speciality: doctor.speciality || doctor.details,
                  details: doctor.details,
                };
          })
      : [],
    chiefComplaints: normalizeStringArray(parsed["chiefComplaints"]),
    patientHistory: coerceString(parsed["patientHistory"]).toUpperCase(),
    allergies: coerceString(parsed["allergies"]).toUpperCase(),
    diagnosis: normalizeStringArray(parsed["diagnosis"]),
    treatmentGiven: normalizeStringArray(parsed["treatmentGiven"]),
    investigations: normalizedInvestigations,
    surgicalProcedures: Array.isArray(parsed["surgicalProcedures"])
      ? parsed["surgicalProcedures"]
          .map((rawEntry) => asRecord(rawEntry))
          .filter((entry): entry is Record<string, unknown> => entry !== null)
          .map((entry) => ({
            id: coerceString(entry["id"]).trim() || createId(),
            procedure: coerceString(entry["procedure"]),
            finding: coerceString(entry["finding"]),
          }))
      : [],
    dietAdvice: normalizeStringArray(parsed["dietAdvice"]),
    dos: normalizeStringArray(parsed["dos"]),
    donts: normalizeStringArray(parsed["donts"]),
    emergencyWarnings: normalizeStringArray(parsed["emergencyWarnings"]),
    doctorNotes: coerceString(parsed["doctorNotes"]),
    referralReason: coerceString(parsed["referralReason"]),
    referredHospital: coerceString(parsed["referredHospital"]),
    referredDepartment: coerceString(parsed["referredDepartment"]),
    referredDoctor: coerceString(parsed["referredDoctor"]),
    urgency:
      parsed["urgency"] === "priority" ||
      parsed["urgency"] === "emergency" ||
      parsed["urgency"] === "routine"
        ? parsed["urgency"]
        : "routine",
    transferMode: coerceString(parsed["transferMode"], "Ambulance"),
    referralSummary: coerceString(parsed["referralSummary"]),
    dischargedToHome: Boolean(parsed["dischargedToHome"]),
    dischargedWithoutConsent: Boolean(parsed["dischargedWithoutConsent"]),
    patientConditionDuringDischarge: coerceString(
      parsed["patientConditionDuringDischarge"],
    ).toUpperCase(),
    provisionalDiagnosisText: coerceString(parsed["provisionalDiagnosisText"]).toUpperCase(),
    followUpDays: normalizeFollowUpDays(parsed["followUpDays"]),
    customFollowUpDays: normalizeCustomFollowUpDays(parsed["customFollowUpDays"]),
    medication: normalizeMedicationList(parsed["medication"], true),
    savedMedicationEntries: normalizeMedicationList(parsed["savedMedicationEntries"], false),
    updatedAt: coerceString(parsed["updatedAt"]),
  };
}

function readDraftFromStorage(key: string): ReferralDraft | null {
  if (typeof window === "undefined" || !window.localStorage) return null;
  const raw = window.localStorage.getItem(key);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ReferralDraft>;
    return normalizeReferralDraft(parsed);
  } catch {
    return null;
  }
}

export function useReferralDraft(patientId: string) {
  const storageKey = useMemo(() => `${STORAGE_NAMESPACE}:${patientId || "new"}`, [patientId]);

  const [draft, setDraft] = useState<ReferralDraft>(createEmptyDraft);
  const [lastSavedAt, setLastSavedAt] = useState<string>("");
  const [hydratedPatientId, setHydratedPatientId] = useState<string>("");
  const skipStorageLoadForPatientRef = useRef<string | null>(null);
  const draftRef = useRef<ReferralDraft>(draft);
  draftRef.current = draft;

  useEffect(() => {
    if (skipStorageLoadForPatientRef.current === patientId) {
      skipStorageLoadForPatientRef.current = null;
      setHydratedPatientId(patientId);
      return;
    }
    if (!patientId) {
      setDraft((prev) => ({ ...createEmptyDraft(), patientId: "", templateId: prev.templateId }));
      setLastSavedAt("");
      setHydratedPatientId("");
      return;
    }
    const fromStorage = readDraftFromStorage(storageKey);
    if (fromStorage) {
      setDraft({ ...fromStorage, patientId });
      setLastSavedAt(fromStorage.updatedAt);
      setHydratedPatientId(patientId);
      return;
    }
    setDraft((prev) => ({ ...createEmptyDraft(), patientId, templateId: prev.templateId }));
    setLastSavedAt("");
    setHydratedPatientId(patientId);
  }, [patientId, storageKey]);

  useEffect(() => {
    if (!patientId) return;
    const interval = window.setInterval(() => {
      const next: ReferralDraft = {
        ...draftRef.current,
        patientId,
        updatedAt: new Date().toISOString(),
      };
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      setLastSavedAt(next.updatedAt);
    }, 4000);
    return () => window.clearInterval(interval);
  }, [patientId, storageKey]);

  const loadDraft = useCallback(
    (
      nextDraft: Partial<ReferralDraft> | Record<string, unknown>,
      targetPatientId?: string,
    ): ReferralDraft => {
      const effectivePatientId = targetPatientId !== undefined ? targetPatientId : patientId;
      const rawUpdatedAt =
        nextDraft && typeof nextDraft === "object"
          ? (nextDraft as Record<string, unknown>)["updatedAt"]
          : undefined;
      const resolvedUpdatedAt =
        typeof rawUpdatedAt === "string" && rawUpdatedAt.trim().length > 0
          ? rawUpdatedAt
          : new Date().toISOString();

      const normalized = normalizeReferralDraft(nextDraft, {
        patientId: effectivePatientId,
        updatedAt: resolvedUpdatedAt,
      });

      if (effectivePatientId && typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(
          `${STORAGE_NAMESPACE}:${effectivePatientId}`,
          JSON.stringify(normalized),
        );
      }

      if (effectivePatientId !== patientId) {
        skipStorageLoadForPatientRef.current = effectivePatientId;
      }

      draftRef.current = normalized;
      setDraft(normalized);
      setLastSavedAt(normalized.updatedAt);
      setHydratedPatientId(effectivePatientId);
      return normalized;
    },
    [patientId],
  );

  return {
    draft,
    setDraft,
    lastSavedAt,
    hydratedPatientId,
    loadDraft,
  };
}
