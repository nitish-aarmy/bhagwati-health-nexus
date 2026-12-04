import type {
  DoctorProfile,
  ReferralDraft,
  ReferralSearchParams,
  SummaryMode,
} from "@/features/referral-summary/types";
import { DEFAULT_REFERRAL_DOCTOR_NAME } from "@/features/referral-summary/useReferralDraft";

function readSearchString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function validateReferralSearch(search: Record<string, unknown>): ReferralSearchParams {
  const out: ReferralSearchParams = {};
  const patientId = readSearchString(search["patientId"]);
  const admissionId = readSearchString(search["admissionId"]);
  const rawMode = readSearchString(search["mode"]);
  const mode: SummaryMode | undefined =
    rawMode === "discharge_summary" || rawMode === "referral_summary" ? rawMode : undefined;
  const admittedAt = readSearchString(search["admittedAt"]);
  const dischargedAt = readSearchString(search["dischargedAt"]);
  const doctorName = readSearchString(search["doctorName"]);
  const ward = readSearchString(search["ward"]);
  const bedNumber = readSearchString(search["bedNumber"]);

  if (patientId !== undefined) out.patientId = patientId;
  if (admissionId !== undefined) out.admissionId = admissionId;
  if (mode !== undefined) out.mode = mode;
  if (admittedAt !== undefined) out.admittedAt = admittedAt;
  if (dischargedAt !== undefined) out.dischargedAt = dischargedAt;
  if (doctorName !== undefined) out.doctorName = doctorName;
  if (ward !== undefined) out.ward = ward;
  if (bedNumber !== undefined) out.bedNumber = bedNumber;

  return out;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function normalizeHandoffDate(value?: string): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "";

  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoDateMatch) {
    const year = Number(isoDateMatch[1]);
    const month = Number(isoDateMatch[2]);
    const day = Number(isoDateMatch[3]);
    return isValidCalendarYmd(year, month, day) ? trimmed : "";
  }

  const isoPrefixMatch = /^(\d{4})-(\d{2})-(\d{2})[T\s]/.exec(trimmed);
  if (isoPrefixMatch) {
    const year = Number(isoPrefixMatch[1]);
    const month = Number(isoPrefixMatch[2]);
    const day = Number(isoPrefixMatch[3]);
    if (!isValidCalendarYmd(year, month, day)) return "";
    return Number.isNaN(Date.parse(trimmed)) ? "" : trimmed.slice(0, 10);
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return "";
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatWardBedNote(ward?: string, bedNumber?: string): string {
  const cleanWard = (ward ?? "").trim();
  const cleanBed = (bedNumber ?? "").trim();
  if (!cleanWard && !cleanBed) return "";
  if (cleanWard && cleanBed) {
    return `IPD WARD: ${cleanWard.toUpperCase()} | BED: ${cleanBed.toUpperCase()}`;
  }
  if (cleanWard) {
    return `IPD WARD: ${cleanWard.toUpperCase()}`;
  }
  return `IPD BED: ${cleanBed.toUpperCase()}`;
}

export function isDefaultDoctorProfile(doctorName: string, doctors: DoctorProfile[]): boolean {
  const trimmedName = doctorName.trim().toUpperCase();
  const isNameDefault = !trimmedName || trimmedName === DEFAULT_REFERRAL_DOCTOR_NAME;
  if (!isNameDefault) return false;

  if (doctors.length === 0) return true;
  if (doctors.length > 1) return false;
  const first = doctors[0];
  if (!first) return true;
  if (first.id === "default-sushil-kr-pandey") return true;
  return (
    first.name.trim().toUpperCase() === DEFAULT_REFERRAL_DOCTOR_NAME &&
    !first.degree.trim() &&
    !first.details.trim()
  );
}

export function isReferralDraftCustomized(draft: ReferralDraft): boolean {
  if (
    draft.chiefComplaints.length > 0 ||
    draft.diagnosis.length > 0 ||
    draft.treatmentGiven.length > 0 ||
    draft.investigations.length > 0 ||
    draft.surgicalProcedures.length > 0 ||
    draft.dietAdvice.length > 0 ||
    draft.dos.length > 0 ||
    draft.donts.length > 0 ||
    draft.emergencyWarnings.length > 0
  ) {
    return true;
  }

  if (
    draft.patientHistory.trim() ||
    draft.allergies.trim() ||
    (draft.provisionalDiagnosisText ?? "").trim() ||
    draft.doctorNotes.trim() ||
    draft.referralReason.trim() ||
    draft.referredHospital.trim() ||
    draft.referredDepartment.trim() ||
    draft.referredDoctor.trim() ||
    draft.referralSummary.trim() ||
    draft.patientConditionDuringDischarge.trim() ||
    draft.templateId.trim()
  ) {
    return true;
  }

  if (
    (draft.admissionId ?? "").trim() ||
    (draft.ward ?? "").trim() ||
    (draft.bedNumber ?? "").trim()
  ) {
    return true;
  }

  if (draft.admissionDate.trim() || draft.dischargeDate.trim()) {
    return true;
  }

  if (draft.dischargedToHome || draft.dischargedWithoutConsent) {
    return true;
  }

  if (!isDefaultDoctorProfile(draft.doctorName, draft.doctors)) {
    return true;
  }

  if (
    draft.savedMedicationEntries.length > 0 ||
    draft.medication.some((row) => row.medicineName.trim().length > 0)
  ) {
    return true;
  }

  if (draft.summaryMode === "referral_summary") {
    return true;
  }

  return false;
}

export function mergeIpdHandoffIntoDraft(
  currentDraft: ReferralDraft,
  handoff: ReferralSearchParams,
  createDoctorId: () => string,
): { nextDraft: ReferralDraft; applied: boolean; preservedExisting: boolean } {
  const hasHandoffFields = Boolean(
    handoff.admissionId ||
    handoff.mode ||
    handoff.admittedAt ||
    handoff.dischargedAt ||
    handoff.doctorName ||
    handoff.ward ||
    handoff.bedNumber,
  );
  if (!hasHandoffFields) {
    return { nextDraft: currentDraft, applied: false, preservedExisting: false };
  }

  const currentAdmissionId = currentDraft.admissionId?.trim() ?? "";
  const handoffAdmissionId = handoff.admissionId?.trim() ?? "";
  if (currentAdmissionId && handoffAdmissionId && currentAdmissionId !== handoffAdmissionId) {
    return { nextDraft: currentDraft, applied: false, preservedExisting: true };
  }

  const draftCustomized = isReferralDraftCustomized(currentDraft);
  const matchesAdmission = Boolean(
    handoffAdmissionId && currentAdmissionId && currentAdmissionId === handoffAdmissionId,
  );

  if (draftCustomized && !matchesAdmission) {
    return { nextDraft: currentDraft, applied: false, preservedExisting: true };
  }

  const nextDraft: ReferralDraft = { ...currentDraft };
  let applied = false;

  const targetMode: SummaryMode = handoff.mode ?? "discharge_summary";
  if (
    (!draftCustomized || (matchesAdmission && currentDraft.summaryMode === "discharge_summary")) &&
    nextDraft.summaryMode !== targetMode
  ) {
    nextDraft.summaryMode = targetMode;
    applied = true;
  }

  if (handoff.admissionId && !nextDraft.admissionId?.trim()) {
    nextDraft.admissionId = handoff.admissionId;
    applied = true;
  }

  const normalizedAdmitted = normalizeHandoffDate(handoff.admittedAt);
  if (normalizedAdmitted && !nextDraft.admissionDate.trim()) {
    nextDraft.admissionDate = normalizedAdmitted;
    applied = true;
  }

  const normalizedDischarged = normalizeHandoffDate(handoff.dischargedAt);
  if (normalizedDischarged && !nextDraft.dischargeDate.trim()) {
    nextDraft.dischargeDate = normalizedDischarged;
    if (targetMode === "discharge_summary" && !nextDraft.dischargedToHome) {
      nextDraft.dischargedToHome = true;
    }
    applied = true;
  }

  if (
    handoff.doctorName?.trim() &&
    isDefaultDoctorProfile(nextDraft.doctorName, nextDraft.doctors)
  ) {
    const upperDoctor = handoff.doctorName.trim().toUpperCase();
    nextDraft.doctorName = upperDoctor;
    nextDraft.doctors = [{ id: createDoctorId(), name: upperDoctor, degree: "", details: "" }];
    applied = true;
  }

  if (handoff.ward?.trim() && !nextDraft.ward?.trim()) {
    nextDraft.ward = handoff.ward.trim();
    applied = true;
  }

  if (handoff.bedNumber?.trim() && !nextDraft.bedNumber?.trim()) {
    nextDraft.bedNumber = handoff.bedNumber.trim();
    applied = true;
  }

  const wardBedNote = formatWardBedNote(handoff.ward, handoff.bedNumber);
  if (wardBedNote && !nextDraft.doctorNotes.trim()) {
    nextDraft.doctorNotes = wardBedNote;
    applied = true;
  }

  // Even if mode was already discharge_summary and nothing else changed, if this is a clean
  // matching/empty handoff with mode specified, treat as applied when mode/admissionId matched.
  if (!applied && handoff.mode && !draftCustomized) {
    nextDraft.summaryMode = handoff.mode;
    applied = true;
  }

  return {
    nextDraft: applied ? nextDraft : currentDraft,
    applied,
    preservedExisting: false,
  };
}
