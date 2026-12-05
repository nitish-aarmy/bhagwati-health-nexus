import type { Database } from "@/integrations/supabase/types";
import { formatDateDMY, formatDateTimeDMY } from "@/lib/utils";

import type {
  DischargeSummaryQueueItem,
  DoctorProfile,
  FollowUpPreset,
  InvestigationRecord,
  MedicationRow,
  ReferralDraft,
  SummaryMode,
  SurgicalProcedureEntry,
} from "@/features/referral-summary/types";

// Local helpers and constants (kept minimal to avoid SSR mismatches)
export const MEDICINE_LIBRARY_KEY = "bhagwati:medicine-library";
export const PATIENT_MEDICINE_LIBRARY_KEY_BASE = "bhagwati:medicine-library:";
export const COMPLAINTS_USER_LIBRARY_KEY = "bhagwati:user:complaints";
export const DIAGNOSIS_USER_LIBRARY_KEY = "bhagwati:user:diagnosis";
export const TREATMENT_USER_LIBRARY_KEY = "bhagwati:user:treatment";
export const SURGICAL_PROCEDURE_LIBRARY_KEY = "bhagwati:user:surgical-procedures";
export const INVESTIGATION_CUSTOM_LIBRARY_KEY = "bhagwati:user:investigation-tests";
export const DIET_USER_LIBRARY_KEY = "bhagwati:user:diet";
export const DOS_USER_LIBRARY_KEY = "bhagwati:user:dos";
export const DONTS_USER_LIBRARY_KEY = "bhagwati:user:donots";
export const EMERGENCY_WARNING_USER_LIBRARY_KEY = "bhagwati:user:emergency-warnings";
export const DOCTOR_LIBRARY_KEY = "bhagwati:user:doctors";
export const DISCHARGE_SUMMARY_QUEUE_KEY = "bhagwati:discharge-summary-queue";
export const SUMMARY_SEQUENCE_KEY = "bhagwati:summary-sequence";

export const PRESET_MEDICINE_LIBRARY: MedicineLibraryItem[] = [];
export const MEDICINE_TYPES: NonNullable<MedicationRow["medicineType"]>[] = [
  "TAB",
  "CAPSULE",
  "SYP",
  "INJ",
  "IV",
  "FLUID",
  "OINTMENT",
  "OIL",
];

export const DEFAULT_DOCTOR_PROFILE: DoctorProfile = {
  id: "default-sushil-kr-pandey",
  name: "DR SUSHIL KR PANDEY MBBS, MS, DNB(GENERAL SURGERY) REG.NO. JMC/2257",
  degree: "",
  details: "",
};

export const ALL_REPORTS_ATTACHED_TEST_ID = "all_reports_attached";
export const ALL_REPORTS_ATTACHED_LABEL = "ALL REPORTS ATTACHED";

export function createId() {
  if (
    typeof globalThis !== "undefined" &&
    globalThis.crypto &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `id_${Date.now().toString(36)}_${Math.random().toString(16).slice(2)}`;
}

export function normalizeDetail(value?: string) {
  return String(value ?? "").trim();
}

export function toUpper(value: string) {
  return String(value ?? "").toUpperCase();
}

export function hasText(value?: string) {
  return String(value ?? "").trim().length > 0;
}

export function doctorDisplayName(doctor: DoctorProfile) {
  const speciality = doctor.speciality || doctor.details;
  return [doctor.name, doctor.degree, speciality, doctor.details]
    .filter((part, index, parts) => hasText(part) && parts.indexOf(part) === index)
    .join(", ");
}

export function joinNonEmpty(items: string[]) {
  return items.filter((s) => hasText(s)).join(", ");
}

export function escapeHtml(unsafe: string) {
  return String(unsafe)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function doctorPrintHtml(name: string) {
  return escapeHtml(name || "").replace(/,\s*/g, "<br>");
}

export function doctorPrintRows(doctors: DoctorProfile[], fallbackDoctorName: string) {
  const printableDoctors =
    doctors.length > 0
      ? doctors
      : [{ id: "fallback", name: fallbackDoctorName, degree: "", details: "" }];
  return printableDoctors
    .map((doctor, index) => {
      const nameParts = String(doctor.name || "-").split(",");
      const name = escapeHtml(nameParts.shift()?.trim() || "-");
      const doctorDetails = [...nameParts, doctor.degree]
        .map((detail) => detail.trim())
        .filter(Boolean)
        .map((detail) => `<div class="doctor-degree">${escapeHtml(detail)}</div>`)
        .join("");
      return `<div class="label">${index === 0 ? "Treating Doctor" : ""}</div><div class="value doctor-value"><span class="doctor-colon">:</span><div class="doctor-details"><div>${name}</div>${doctorDetails}</div></div>`;
    })
    .join("");
}

export function doctorPrintValue(name: string) {
  return String(name || "");
}

export function toInvestigationId(prefix: string, name: string) {
  return `${prefix}_${String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")}`;
}

export function financialYear() {
  const now = new Date();
  const startYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${String(startYear).slice(-2)}-${String(startYear + 1).slice(-2)}`;
}

export function nextSummaryId(
  summaryMode: SummaryMode,
  existingSummaryIds: Iterable<string> = [],
  options?: { persist?: boolean },
) {
  const prefix = summaryMode === "referral_summary" ? "REF" : "DIS";
  const year = financialYear();
  const key = `${prefix}-${year}`;
  const idPrefix = `BH/${prefix}/${year}`;
  const existingSet = new Set<string>();
  let maxExistingSeq = 0;

  const collectId = (rawId: unknown) => {
    const id = String(rawId ?? "").trim();
    if (!id) return;
    existingSet.add(id);
    if (id.startsWith(idPrefix)) {
      const suffix = id.slice(idPrefix.length);
      if (/^\d+$/.test(suffix)) {
        const parsedSeq = Number.parseInt(suffix, 10);
        if (Number.isFinite(parsedSeq) && parsedSeq > maxExistingSeq) {
          maxExistingSeq = parsedSeq;
        }
      }
    }
  };

  for (const id of existingSummaryIds) {
    collectId(id);
  }
  for (const item of readSummaryQueue()) {
    collectId(item.summaryId);
  }

  let sequence = 0;
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      sequence = Math.max(maxExistingSeq + 1, Date.now() % 100000);
      while (existingSet.has(`${idPrefix}${String(sequence).padStart(3, "0")}`)) {
        sequence += 1;
      }
    } else {
      let stored: Record<string, unknown> = {};
      try {
        const parsedStored = JSON.parse(
          window.localStorage.getItem(SUMMARY_SEQUENCE_KEY) || "{}",
        ) as unknown;
        if (parsedStored && typeof parsedStored === "object" && !Array.isArray(parsedStored)) {
          stored = parsedStored as Record<string, unknown>;
        }
      } catch {
        stored = {};
      }
      const rawStoredSeq = Number(stored[key] ?? 0);
      const storedSeq =
        Number.isFinite(rawStoredSeq) && rawStoredSeq > 0 ? Math.floor(rawStoredSeq) : 0;
      sequence = Math.max(storedSeq, maxExistingSeq) + 1;
      while (existingSet.has(`${idPrefix}${String(sequence).padStart(3, "0")}`)) {
        sequence += 1;
      }
      if (options?.persist !== false) {
        window.localStorage.setItem(
          SUMMARY_SEQUENCE_KEY,
          JSON.stringify({ ...stored, [key]: sequence }),
        );
      }
    }
  } catch {
    sequence = Math.max(maxExistingSeq + 1, Date.now() % 100000);
    while (existingSet.has(`${idPrefix}${String(sequence).padStart(3, "0")}`)) {
      sequence += 1;
    }
  }
  return `${idPrefix}${String(sequence).padStart(3, "0")}`;
}

export function readSummaryQueue() {
  if (typeof window === "undefined") return [] as DischargeSummaryQueueItem[];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DISCHARGE_SUMMARY_QUEUE_KEY) || "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item): item is DischargeSummaryQueueItem =>
          Boolean(item?.patientName && item?.preparedAt),
        )
      : [];
  } catch {
    return [] as DischargeSummaryQueueItem[];
  }
}

export function buildSummaryQueueItem({
  patientId,
  patientName,
  summaryMode,
  status,
  draft,
  summaryId,
}: {
  patientId: string;
  patientName: string;
  summaryMode: SummaryMode;
  status: DischargeSummaryQueueItem["status"];
  draft: Partial<unknown>;
  summaryId?: string;
}): DischargeSummaryQueueItem {
  return {
    id: createId(),
    summaryId: summaryId || nextSummaryId(summaryMode),
    patientId,
    patientName: toUpper(patientName),
    summaryMode,
    preparedAt: new Date().toISOString(),
    status,
    draftSnapshot: draft,
  };
}

export type MedicineLibraryItem = {
  id: string;
  type: MedicationRow["medicineType"];
  name: string;
  suggestedDose?: string;
};

// cleaned stray insertion removed above; helper functions and the main createReferralHtml
// implementation follow later in this file.

export function foodTimingPrintLabel(value?: string) {
  if (!value) return "";
  const labels: Record<string, string> = {
    empty_stomach: "EMPTY STOMACH",
    after_meal: "AFTER MEAL",
    before_breakfast: "BEFORE BREAKFAST",
    after_breakfast: "AFTER BREAKFAST",
    after_lunch: "AFTER LUNCH",
    after_lunch_2: "AFTER LUNCH",
    none: "",
  };
  return labels[value] ?? "";
}

export function medicationSchedulePrintBlock(row: MedicationRow) {
  const line1 =
    `${row.medicineType ? `${row.medicineType} ` : ""}${row.medicineName || "DRUG"}`.trim();
  const foodLabel = foodTimingPrintLabel(row.foodTiming);
  const doseToken = row.dose?.trim() || "1";
  const doseLine = [doseToken, row.medicineType || "TAB", foodLabel].filter(Boolean).join(" ");
  const timeParts = [
    row.morning ? "OD" : "",
    row.afternoon ? "BD" : "",
    row.tds ? "TDS" : "",
    row.hs ? "HS" : "",
    row.sos ? "SOS" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const duration = row.durationDays ? `${row.durationDays} DAYS` : "";
  const scheduleLine = [timeParts || "", duration ? `FOR ${duration}` : ""]
    .filter(Boolean)
    .join(" ");
  return `${line1}\n${doseLine}${scheduleLine ? `\n${scheduleLine}` : ""}`;
}

export function formatFollowUpAfterLabel(days: number | 0, customDays: number) {
  const resolvedDays = Number(days) > 0 ? Number(days) : Number(customDays) || 0;
  if (!resolvedDays) return "";
  return `FOLLOW UP AFTER ${resolvedDays} DAYS`;
}

export function formatInvestigationRecord(record: InvestigationRecord) {
  const parameterBits = record.parameters
    .filter((item) => item.result.trim().length > 0)
    .map((item) => `${item.name}: ${item.result}${item.unit ? ` ${item.unit}` : ""}`);

  if (parameterBits.length === 0) return record.testName;
  return `${record.testName} (${parameterBits.join(", ")})`;
}

export function formatInvestigationsForDocument(investigations: InvestigationRecord[]) {
  if (investigations.length === 0) return "-";
  if (
    investigations.some((investigation) => investigation.testId === ALL_REPORTS_ATTACHED_TEST_ID)
  ) {
    return ALL_REPORTS_ATTACHED_LABEL.replace(/ALL\s*/i, "");
  }
  const withInlineReportTag = investigations.map(formatInvestigationRecord).join(", ");
  return withInlineReportTag;
}

export function formatSurgicalProceduresForDocument(surgicalProcedures: SurgicalProcedureEntry[]) {
  if (surgicalProcedures.length === 0) return "-";
  return surgicalProcedures
    .map((entry) => `${entry.procedure}${entry.finding.trim() ? `: ${entry.finding.trim()}` : ""}`)
    .join("; ");
}

export function createReferralHtml({
  patientName,
  patientRegistrationId,
  ageGender,
  summaryId,
  draft,
}: {
  patientName: string;
  patientRegistrationId: string;
  ageGender: string;
  summaryId: string;
  draft: ReferralDraft;
}) {
  const medicationLines = [...draft.savedMedicationEntries, ...draft.medication]
    .filter((m) => m.medicineName.trim().length > 0)
    .map(medicationSchedulePrintBlock);

  const summaryLabel =
    draft.summaryMode === "referral_summary" ? "REFERRAL SUMMARY" : "DISCHARGE SUMMARY";
  const summaryIdLabel = draft.summaryMode === "referral_summary" ? "Referral ID" : "Discharge ID";
  const treatingDoctors =
    draft.doctors.length > 0 ? draft.doctors.map(doctorDisplayName) : [draft.doctorName || "-"];

  // Keep primary patient identifiers on the left and admission details on the right.
  const patientDetailRows = `
    <div class="patient-details-columns">
      <div class="details-grid">
        <div class="label">${summaryIdLabel}</div><div class="colon">:</div><div class="value">${escapeHtml(summaryId)}</div>
        <div class="label">Patient Registration ID</div><div class="colon">:</div><div class="value">${escapeHtml(patientRegistrationId)}</div>
        <div class="label">Patient Name</div><div class="colon">:</div><div class="value">${escapeHtml(patientName || "-")}</div>
        <div class="label">Age/Sex</div><div class="colon">:</div><div class="value">${escapeHtml(ageGender || "-")}</div>
      </div>
      <div class="details-grid">
        <div class="label">Admission Date</div><div class="colon">:</div><div class="value">${escapeHtml(hasText(draft.admissionDate) ? formatDateDMY(draft.admissionDate) : "-")}</div>
        <div class="label">Discharge Date</div><div class="colon">:</div><div class="value">${escapeHtml(hasText(draft.dischargeDate) ? formatDateDMY(draft.dischargeDate) : "-")}</div>
        ${doctorPrintRows(draft.doctors, draft.doctorName || "-")}
      </div>
    </div>
  `;

  const clinicalPairs: Array<[string, string]> = [];
  if (draft.chiefComplaints.length > 0)
    clinicalPairs.push(["Chief Complaints", joinNonEmpty(draft.chiefComplaints)]);
  if (hasText(draft.patientHistory))
    clinicalPairs.push(["Past Medical History", draft.patientHistory.toUpperCase()]);
  if (hasText(draft.allergies)) clinicalPairs.push(["Allergies", draft.allergies.toUpperCase()]);
  if (draft.provisionalDiagnosisText && draft.provisionalDiagnosisText.trim().length > 0)
    clinicalPairs.push(["Discharge Diagnosis", draft.provisionalDiagnosisText.toUpperCase()]);
  else if (draft.diagnosis.length > 0)
    clinicalPairs.push(["Discharge Diagnosis", joinNonEmpty(draft.diagnosis)]);
  if (draft.investigations.length > 0)
    clinicalPairs.push(["Investigations", formatInvestigationsForDocument(draft.investigations)]);
  if (draft.surgicalProcedures.length > 0)
    clinicalPairs.push([
      "Surgical Procedure",
      formatSurgicalProceduresForDocument(draft.surgicalProcedures),
    ]);
  if (draft.treatmentGiven.length > 0)
    clinicalPairs.push(["Medical Management", joinNonEmpty(draft.treatmentGiven)]);
  const medicalManagementIndex = clinicalPairs.findIndex(
    ([label]) => label === "Medical Management",
  );
  const initialClinicalPairs =
    medicalManagementIndex >= 0 ? clinicalPairs.slice(0, medicalManagementIndex) : clinicalPairs;
  const postManagementPairs =
    medicalManagementIndex >= 0 ? clinicalPairs.slice(medicalManagementIndex) : [];
  const detailsGrid = (pairs: Array<[string, string]>, className = "") =>
    pairs.length
      ? `
      <div class="details-grid ${className}">
        ${pairs
          .map(
            (p) =>
              `<div class="label">${escapeHtml(p[0])}</div><div class="colon">:</div><div class="value">${escapeHtml(p[1])}</div>`,
          )
          .join("")}
      </div>
    `
      : "";
  const clinicalRows = detailsGrid(initialClinicalPairs);
  const postManagementRows = detailsGrid(postManagementPairs, "flow-details-grid");

  const summaryRows =
    hasText(draft.referralSummary) && draft.summaryMode === "referral_summary"
      ? `<h2>Discharge Summary</h2><div class="summary-text">${escapeHtml(draft.referralSummary)}</div>`
      : "";

  const referralPairs: Array<[string, string]> = [];
  if (hasText(draft.referralReason)) referralPairs.push(["Reason", draft.referralReason]);
  if (hasText(draft.referredHospital))
    referralPairs.push(["Referred Hospital", draft.referredHospital]);
  if (hasText(draft.referredDepartment))
    referralPairs.push(["Referred Department", draft.referredDepartment]);
  if (hasText(draft.referredDoctor)) referralPairs.push(["Referred Doctor", draft.referredDoctor]);
  if (hasText(draft.urgency)) referralPairs.push(["Urgency", draft.urgency]);
  if (hasText(draft.transferMode)) referralPairs.push(["Transfer Mode", draft.transferMode]);
  if (hasText(draft.referralSummary)) referralPairs.push([summaryLabel, draft.referralSummary]);
  const referralRows = referralPairs.length
    ? `
      <div class="details-grid">
        ${referralPairs
          .map(
            (p) =>
              `<div class="label">${escapeHtml(p[0])}</div><div class="colon">:</div><div class="value">${escapeHtml(p[1])}</div>`,
          )
          .join("")}
      </div>
    `
    : "";

  const dischargePairs: Array<[string, string]> = [];
  if (draft.dischargedToHome)
    dischargePairs.push(["Discharge Status", "PATIENT DISCHARGED TO HOME"]);
  if (hasText(draft.patientConditionDuringDischarge))
    dischargePairs.push([
      "Patient Condition During Discharge",
      draft.patientConditionDuringDischarge.toUpperCase(),
    ]);
  if (draft.dischargedWithoutConsent)
    dischargePairs.push(["Discharge Status", "PATIENT DISCHARGED WITHOUT DOCTOR CONSENT"]);
  const dischargeOnlyRows = dischargePairs.length
    ? `
      <div class="details-grid">
        ${dischargePairs
          .map(
            (p) =>
              `<div class="label">${escapeHtml(p[0])}</div><div class="colon">:</div><div class="value discharge-value"><div class="discharge-details">${escapeHtml(p[1])}</div></div>`,
          )
          .join("")}
      </div>
    `
    : "";

  const advicePairs: Array<[string, string]> = [];
  const followUpLabelText = formatFollowUpAfterLabel(draft.followUpDays, draft.customFollowUpDays);
  if (followUpLabelText) advicePairs.push(["Follow Ups After", followUpLabelText]);
  if (draft.dietAdvice.length > 0)
    advicePairs.push(["Post Operative Precautionary Advice", joinNonEmpty(draft.dietAdvice)]);
  if (draft.dos.length > 0) advicePairs.push(["Do's", joinNonEmpty(draft.dos)]);
  if (draft.donts.length > 0) advicePairs.push(["Don'ts", joinNonEmpty(draft.donts)]);
  if (draft.emergencyWarnings.length > 0)
    advicePairs.push(["Emergency Warnings", joinNonEmpty(draft.emergencyWarnings)]);
  const adviceRows = advicePairs.length
    ? `
      <div class="details-grid">
        ${advicePairs
          .map(
            (p) =>
              `<div class="label">${escapeHtml(p[0])}</div><div class="colon">:</div><div class="value">${escapeHtml(p[1])}</div>`,
          )
          .join("")}
      </div>
    `
    : "";

  return `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <title>${summaryLabel}</title>
      <style>
        @page { size: A4; margin: 2in 14mm 1in 14mm; }
        body { font-family: Arial, sans-serif; color: #111; font-size: 11.5px; line-height: 1.35; position: relative; min-height: 297mm; }
        h1, h2 { margin: 0; }
        h1 { font-size: 16px; text-align: center; }
        .print-header h1 { grid-column: 2; }
        .print-header { display: grid; grid-template-columns: 1fr 1fr 1fr; align-items: center; }
        .print-header .muted { grid-column: 3; text-align: right; }
        .doctor-value { display: grid; grid-template-columns: 6px minmax(0, 1fr); column-gap: 0; text-align: left; }
        .doctor-details { min-width: 0; }
        .doctor-degree { margin-left: 0; }
        .discharge-value { display: grid; grid-template-columns: 6px minmax(0, 1fr); column-gap: 0; text-align: left; }
        .discharge-details { min-width: 0; }
        .signature-name { margin-top: 4px; font-weight: 700; }
        h2 { font-size: 12.5px; margin-top: 0; border-bottom: 1px solid #ddd; padding-bottom: 3px; }
        .muted { color: #444; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin-top: 8px; }
        .details-grid { display: grid; grid-template-columns: 160px 8px 1fr; gap: 2px 8px; align-items: start; }
        .flow-columns { column-count: 2; column-gap: 10px; column-fill: auto; margin-top: 10px; }
        .flow-columns > * { break-inside: avoid; page-break-inside: avoid; }
        .flow-details-grid { margin-top: 0; }
        .patient-details-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
        .patient-details-columns .details-grid { grid-template-columns: 120px 8px minmax(0, 1fr); }
        .details-grid .label { font-weight: 700; font-size: 11px; }
        .details-grid .value { font-size: 11px; }
        .summary-text { white-space: pre-line; font-size: 11px; margin-top: 6px; }
        .card { border: 1px solid #ddd; border-radius: 8px; padding: 8px; margin-top: 8px; }
        .split { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
        .panel { border: 1px solid #ddd; border-radius: 8px; padding: 8px; }
        ul { margin: 6px 0 0 18px; padding: 0; }
        li { white-space: pre-line; margin-bottom: 5px; }
        .row { margin-top: 5px; }
        .footer {
          position: fixed;
          right: 6mm;
          bottom: 6mm;
          left: auto;
          display: flex;
          justify-content: flex-end;
          width: calc(100% - 12mm);
          z-index: 1;
          pointer-events: none;
        }
        .footer-grid {
          display: grid;
          grid-template-columns: 160px 100px;
          gap: 12px;
          align-items: end;
          margin-left: auto;
          justify-items: end;
          width: max-content;
          pointer-events: auto;
        }
        .footer-cell { text-align: left; }
        .footer-line { margin: 0; }
        .footer-label { margin: 0 0 8px; font-size: 10px; font-weight: 700; }
        .footer-underline {
          margin: 0;
          width: 100%;
          min-height: 18px;
          border-bottom: 1px solid #111;
        }
        .signature-name { margin-top: 6px; font-weight: 700; font-size: 10.5px; white-space: normal; word-break: break-word; max-width: 160px; }
        .doctor-signature-block { margin-top: 6px; }
        .hospital-seal { margin-left: 0; }
      </style>
    </head>
    <body>
      <header class="print-header"><h1>${summaryLabel}</h1><div class="muted">Generated on ${formatDateTimeDMY(new Date())}</div></header>

      <div class="card">
        ${patientDetailRows}
      </div>

      ${clinicalRows ? `<div class="panel full-width-clinical">${clinicalRows}</div>` : ""}

      <div class="flow-columns">
        ${postManagementRows ? `<div class="panel">${postManagementRows}</div>` : ""}
        ${medicationLines.length > 0 ? `<div class="panel"><h2>Medications and Advice</h2><ul>${medicationLines.map((line) => `<li>${escapeHtml(String(line).toUpperCase())}</li>`).join("")}</ul></div>` : ""}
        ${hasText(draft.doctorNotes) ? `<div class="panel"><h2>Other Advice</h2><div class="summary-text">${escapeHtml(draft.doctorNotes)}</div></div>` : ""}
        ${draft.summaryMode === "referral_summary" && (referralRows || adviceRows) ? `<div class="panel">${draft.summaryMode === "referral_summary" ? "<h2>Referral Details</h2>" : ""}${referralRows}${adviceRows ? `<h2 style="margin-top: 10px;">Advice</h2>${adviceRows}` : ""}</div>` : ""}
        ${draft.summaryMode !== "referral_summary" && (dischargeOnlyRows || adviceRows) ? `<div class="panel">${dischargeOnlyRows}${adviceRows ? `<h2 style="margin-top: 10px;">Advice</h2>${adviceRows}` : ""}</div>` : ""}
      </div>
      <div class="footer">
        <div class="footer-grid">
          <div class="footer-cell doctor-signature-block">
            <p class="footer-label">Doctor Signature</p>
            <p class="footer-underline"></p>
            <p class="signature-name">${doctorPrintHtml(treatingDoctors[0] || "-")}</p>
          </div>
          <div class="footer-cell hospital-seal" style="margin-left: 14px;">
            <p class="footer-label" style="margin-left: 14px;">Hospital Seal</p>
            <p class="footer-underline" style="margin-left: 14px;"></p>
          </div>
        </div>
      </div>
    </body>
  </html>`;
}

export const FOLLOW_UP_OPTIONS: Array<{ label: string; value: FollowUpPreset | 0 }> = [
  { label: "5 DAYS", value: 5 },
  { label: "7 DAYS", value: 7 },
  { label: "15 DAYS", value: 15 },
  { label: "Custom", value: 0 },
];

export type PatientRow = Database["public"]["Tables"]["patients"]["Row"];
export type ReferralSummaryRow = Database["public"]["Tables"]["referral_summaries"]["Row"];

export type SavedSummaryEntry = {
  id: string;
  summary_id: string;
  patient_id: string | null;
  patient_name: string;
  summary_mode: SummaryMode;
  status: "draft" | "ready";
  draft_snapshot: Record<string, unknown>;
  updated_at: string;
  source: "db" | "local";
};

export function normalizeSummaryStatus(status: string): "draft" | "ready" {
  return status === "draft" ? "draft" : "ready";
}
