import type { Database } from "@/integrations/supabase/types";

export const CANONICAL_WARDS = ["General", "Private", "ICU"] as const;
export type CanonicalWard = (typeof CANONICAL_WARDS)[number];

export const IPD_STATUSES = [
  "requested",
  "admitted",
  "under_treatment",
  "discharge_planned",
  "discharged",
  "cancelled",
] as const;
export type IpdAdmissionStatus = (typeof IPD_STATUSES)[number];

export const ACTIVE_BED_STATUSES: ReadonlySet<IpdAdmissionStatus> = new Set([
  "admitted",
  "under_treatment",
  "discharge_planned",
]);

export type IpdAdmissionRow = Database["public"]["Tables"]["ipd_admissions"]["Row"];
export type IpdAdmissionUpdate = Database["public"]["Tables"]["ipd_admissions"]["Update"];
export type IpdAdmissionInsert = Database["public"]["Tables"]["ipd_admissions"]["Insert"];
export type PatientRow = Database["public"]["Tables"]["patients"]["Row"];
export type PatientSummary = Pick<PatientRow, "full_name" | "uhid" | "phone">;

export interface IpdAdmissionWithPatient extends IpdAdmissionRow {
  patients?: PatientSummary | null;
}

export interface ReferralSearchParams {
  patientId?: string;
  admissionId?: string;
  mode?: "discharge_summary" | "referral_summary";
  admittedAt?: string;
  dischargedAt?: string;
  doctorName?: string;
  ward?: string;
  bedNumber?: string;
}

export function normalizeWard(raw: string | null | undefined): CanonicalWard | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "general") return "General";
  if (lower === "private") return "Private";
  if (lower === "icu") return "ICU";
  return null;
}

export function isActiveBedStatus(status: string): boolean {
  return ACTIVE_BED_STATUSES.has(status as IpdAdmissionStatus);
}

export function formatIpdStatus(status: string): string {
  return status
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function statusBadgeVariant(
  status: string,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case "admitted":
    case "under_treatment":
      return "default";
    case "requested":
    case "discharge_planned":
      return "secondary";
    case "cancelled":
      return "destructive";
    case "discharged":
    default:
      return "outline";
  }
}

export function findBedConflict(
  admissions: readonly IpdAdmissionWithPatient[],
  params: {
    ward: CanonicalWard | null;
    bedNumber: string;
    excludeAdmissionId?: string | undefined;
  },
): IpdAdmissionWithPatient | null {
  const normalizedBed = params.bedNumber.trim().toLowerCase();
  if (!params.ward || !normalizedBed) return null;

  const conflict = admissions.find((row) => {
    if (params.excludeAdmissionId && row.id === params.excludeAdmissionId) {
      return false;
    }
    if (!isActiveBedStatus(row.admission_status)) {
      return false;
    }
    if (normalizeWard(row.ward) !== params.ward) {
      return false;
    }
    return (row.bed_number ?? "").trim().toLowerCase() === normalizedBed;
  });

  return conflict ?? null;
}

export function toIpdWriteError(
  error: { message?: string; code?: string } | null | undefined,
  ward: string | null | undefined,
  bed: string | null | undefined,
): Error {
  const message = error?.message ?? "";
  if (error?.code === "23505" || /ipd_admissions_active_bed_key/.test(message)) {
    return new Error(
      `Bed ${bed ?? ""} in ${ward ?? ""} ward was just taken by another admission. The board has been refreshed; choose another bed.`,
    );
  }
  return new Error(message || "Could not save the admission");
}

export function validateAndBuildAdmissionUpdate(params: {
  admissions: readonly IpdAdmissionWithPatient[];
  admission: IpdAdmissionWithPatient;
  nextStatus: IpdAdmissionStatus;
  wardInput: string;
  bedNumberInput: string;
  attendingDoctorInput: string;
  nursingNotesInput: string;
  doctorNotesInput: string;
  notesInput: string;
  nowIso?: string | undefined;
}): IpdAdmissionUpdate {
  const normalizedWard = normalizeWard(params.wardInput);
  const trimmedBed = params.bedNumberInput.trim();
  const active = isActiveBedStatus(params.nextStatus);

  if (active) {
    if (!normalizedWard) {
      throw new Error("Select a canonical ward (General, Private, or ICU)");
    }
    if (!trimmedBed) {
      throw new Error("Bed number is required when admitting or updating an active inpatient");
    }
    const conflict = findBedConflict(params.admissions, {
      ward: normalizedWard,
      bedNumber: trimmedBed,
      excludeAdmissionId: params.admission.id,
    });
    if (conflict) {
      const occupant = conflict.patients?.full_name ?? "another inpatient";
      throw new Error(
        `Bed ${trimmedBed} in ${normalizedWard} ward is already occupied by ${occupant}`,
      );
    }
  } else if (params.wardInput.trim() && !normalizedWard) {
    throw new Error("Ward must be General, Private, or ICU");
  }

  const nowIso = params.nowIso ?? new Date().toISOString();
  const dischargedAt =
    params.nextStatus === "discharged"
      ? (params.admission.discharged_at ?? nowIso)
      : active || params.nextStatus === "requested"
        ? null
        : params.admission.discharged_at;

  return {
    admission_status: params.nextStatus,
    ward: normalizedWard,
    bed_number: trimmedBed || null,
    attending_doctor: params.attendingDoctorInput.trim() || null,
    nursing_notes: params.nursingNotesInput.trim() || null,
    doctor_notes: params.doctorNotesInput.trim() || null,
    notes: params.notesInput.trim() || null,
    discharged_at: dischargedAt,
  };
}

export function validateAndBuildDirectAdmissionInsert(params: {
  admissions: readonly IpdAdmissionWithPatient[];
  patientId: string;
  status: IpdAdmissionStatus;
  wardInput: string;
  bedNumberInput: string;
  attendingDoctorInput: string;
  admittedAtInput: string;
  nursingNotesInput: string;
  doctorNotesInput: string;
  notesInput: string;
}): IpdAdmissionInsert {
  if (!params.patientId) {
    throw new Error("Select a registered patient");
  }
  const normalizedWard = normalizeWard(params.wardInput);
  const trimmedBed = params.bedNumberInput.trim();
  const active = isActiveBedStatus(params.status);

  if (active) {
    if (!normalizedWard) {
      throw new Error("Select a canonical ward (General, Private, or ICU)");
    }
    if (!trimmedBed) {
      throw new Error("Bed number is required for active IPD admissions");
    }
    const conflict = findBedConflict(params.admissions, {
      ward: normalizedWard,
      bedNumber: trimmedBed,
    });
    if (conflict) {
      const occupant = conflict.patients?.full_name ?? "another inpatient";
      throw new Error(
        `Bed ${trimmedBed} in ${normalizedWard} ward is already occupied by ${occupant}`,
      );
    }
  }

  const parsedDate = params.admittedAtInput ? new Date(params.admittedAtInput) : new Date();
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error("Enter a valid admission date and time");
  }

  return {
    patient_id: params.patientId,
    admission_status: params.status,
    ward: normalizedWard,
    bed_number: trimmedBed || null,
    attending_doctor: params.attendingDoctorInput.trim() || null,
    admitted_at: parsedDate.toISOString(),
    discharged_at: params.status === "discharged" ? parsedDate.toISOString() : null,
    nursing_notes: params.nursingNotesInput.trim() || null,
    doctor_notes: params.doctorNotesInput.trim() || null,
    notes: params.notesInput.trim() || null,
  };
}

export function buildReferralHandoffSearch(
  admission: IpdAdmissionWithPatient,
): ReferralSearchParams {
  const admittedAt = admission.admitted_at ? admission.admitted_at.slice(0, 10) : "";
  const dischargedAt = admission.discharged_at ? admission.discharged_at.slice(0, 10) : "";
  const doctorName = (admission.attending_doctor ?? "").trim();
  const ward = normalizeWard(admission.ward) ?? (admission.ward ?? "").trim();
  const bedNumber = (admission.bed_number ?? "").trim();

  const searchParams: ReferralSearchParams = {
    patientId: admission.patient_id,
    admissionId: admission.id,
    mode: "discharge_summary",
  };
  if (admittedAt) searchParams.admittedAt = admittedAt;
  if (dischargedAt) searchParams.dischargedAt = dischargedAt;
  if (doctorName) searchParams.doctorName = doctorName;
  if (ward) searchParams.ward = ward;
  if (bedNumber) searchParams.bedNumber = bedNumber;

  return searchParams;
}

export function toLocalDateTimeInputValue(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
