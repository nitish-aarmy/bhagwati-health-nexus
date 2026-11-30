// DPDP-1: Digital Personal Data Protection Act, 2023 — consent, notice and
// data-subject rights.  *** NEEDS LEGAL REVIEW *** before go-live: purposes,
// wording, retention and erasure scope are an engineering draft.
import {
  getSupabaseConnectionConfig,
  resolveLocalDataSubjectRequest,
  supabase,
} from "@/integrations/supabase/client";
import { recordAudit } from "@/lib/audit";

/** Bump when the privacy notice text changes; every consent stores it. */
export const PRIVACY_NOTICE_VERSION = "2026-11-30-draft";

export type ConsentPurpose = "treatment" | "reminders" | "referral_sharing" | "marketing";
export type ConsentChannel = "front_desk" | "portal";
export type DataRequestType = "export" | "erasure" | "correction";

export const CONSENT_PURPOSES: ReadonlyArray<{
  id: ConsentPurpose;
  label: string;
  description: string;
  required: boolean;
}> = [
  {
    id: "treatment",
    label: "Treatment and medical records",
    description:
      "Use my details and health information to register, treat and bill me, and keep my medical records as the law requires.",
    required: true,
  },
  {
    id: "reminders",
    label: "Appointment and follow-up reminders",
    description: "Contact me by SMS, WhatsApp or phone about appointments, reports and follow-ups.",
    required: false,
  },
  {
    id: "referral_sharing",
    label: "Share with doctors I am referred to",
    description:
      "Share my referral or discharge summary with the doctor or hospital I am referred to or referred from.",
    required: false,
  },
  {
    id: "marketing",
    label: "Health camps and hospital news",
    description: "Tell me about health camps, health check-up offers and hospital news.",
    required: false,
  },
];

export type ConsentRow = {
  id: string;
  patient_id: string;
  purpose: ConsentPurpose;
  notice_version: string;
  channel: ConsentChannel;
  granted_at: string;
  captured_by: string | null;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
};

export type DataRequestRow = {
  id: string;
  patient_id: string;
  request_type: DataRequestType;
  status: "pending" | "completed" | "rejected";
  details: string | null;
  requested_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
};

function errorText(error: { message: string; code?: string } | null, fallback: string): string {
  if (!error) return fallback;
  return error.message || fallback;
}

/** Active (not withdrawn) consent per purpose. */
export function activeConsentByPurpose(
  rows: ReadonlyArray<ConsentRow>,
): Partial<Record<ConsentPurpose, ConsentRow>> {
  const out: Partial<Record<ConsentPurpose, ConsentRow>> = {};
  for (const row of rows) if (row.withdrawn_at == null) out[row.purpose] = row;
  return out;
}

/** Throws unless every required purpose is included. */
export function assertRequiredConsents(purposes: ReadonlyArray<ConsentPurpose>): void {
  const missing = CONSENT_PURPOSES.filter((p) => p.required && !purposes.includes(p.id));
  if (missing.length > 0) {
    throw new Error(`Consent needed: ${missing.map((p) => p.label).join(", ")}`);
  }
}

export async function listConsents(patientId: string): Promise<ConsentRow[]> {
  const { data, error } = await supabase
    .from("patient_consents")
    .select("*")
    .eq("patient_id", patientId)
    .order("granted_at", { ascending: false });
  if (error) throw new Error(errorText(error, "Could not load consents"));
  return (data ?? []) as ConsentRow[];
}

/** Records a grant for each purpose that is not already active. */
export async function recordConsents(
  patientId: string,
  purposes: ReadonlyArray<ConsentPurpose>,
  channel: ConsentChannel,
): Promise<number> {
  const active = activeConsentByPurpose(await listConsents(patientId));
  const rows = purposes
    .filter((p) => !active[p])
    .map((purpose) => ({
      patient_id: patientId,
      purpose,
      channel,
      notice_version: PRIVACY_NOTICE_VERSION,
    }));
  if (rows.length === 0) return 0;
  const { error } = await supabase.from("patient_consents").insert(rows);
  if (error) throw new Error(errorText(error, "Could not record consent"));
  return rows.length;
}

export async function withdrawConsent(consentId: string): Promise<void> {
  const { error } = await supabase
    .from("patient_consents")
    .update({ withdrawn_at: new Date().toISOString() })
    .eq("id", consentId);
  if (error) throw new Error(errorText(error, "Could not withdraw consent"));
}

export async function listDataRequests(patientId?: string): Promise<DataRequestRow[]> {
  let query = supabase.from("data_subject_requests").select("*");
  if (patientId) query = query.eq("patient_id", patientId);
  const { data, error } = await query.order("requested_at", { ascending: false });
  if (error) throw new Error(errorText(error, "Could not load data requests"));
  return (data ?? []) as DataRequestRow[];
}

export async function fileDataRequest(
  patientId: string,
  type: DataRequestType,
  details: string,
): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  const { error } = await supabase.from("data_subject_requests").insert({
    patient_id: patientId,
    request_type: type,
    details: details.trim().slice(0, 2000) || null,
    requested_by: auth.user?.id ?? null,
  });
  if (error?.code === "23505") {
    throw new Error(`You already have a pending ${type} request. We will update you on it.`);
  }
  if (error) throw new Error(errorText(error, "Could not file the request"));
}

export async function resolveDataRequest(
  requestId: string,
  status: "completed" | "rejected",
  note: string,
): Promise<void> {
  if (getSupabaseConnectionConfig().mode === "cloud") {
    const { error } = await supabase.rpc("resolve_data_subject_request", {
      _request_id: requestId,
      _status: status,
      _note: note,
    });
    if (error) throw new Error(errorText(error, "Could not resolve the request"));
    return;
  }
  const result = resolveLocalDataSubjectRequest(requestId, status, note);
  if (!result.ok) throw new Error(result.error);
}

const EXPORT_TABLES = [
  ["appointments", "scheduled_at"],
  ["ipd_admissions", "admitted_at"],
  ["lab_orders", "created_at"],
  ["invoices", "created_at"],
  ["payment_transactions", "created_at"],
  ["patient_consents", "granted_at"],
  ["data_subject_requests", "requested_at"],
] as const;

export type PatientDataExport = {
  format: "bhagwati-health-nexus/patient-export";
  version: 1;
  generated_at: string;
  privacy_notice_version: string;
  note: string;
  patient: Record<string, unknown> | null;
  records: Record<string, unknown[]>;
  unavailable: string[];
};

/**
 * Self-service copy of the signed-in patient's own data (right to access).
 * Uses the normal API, so it returns exactly what row-level security lets
 * the patient read (e.g. lab results only once released).
 */
export async function buildPatientDataExport(patientId: string): Promise<PatientDataExport> {
  const { data: patient, error } = await supabase
    .from("patients")
    .select("*")
    .eq("id", patientId)
    .maybeSingle();
  if (error) throw new Error(errorText(error, "Could not load your record"));
  const records: Record<string, unknown[]> = {};
  const unavailable: string[] = [];
  for (const [table, orderBy] of EXPORT_TABLES) {
    const { data, error: tableError } = await supabase
      .from(table)
      .select("*")
      .eq("patient_id", patientId)
      .order(orderBy, { ascending: true });
    if (tableError) unavailable.push(table);
    else records[table] = (data ?? []) as unknown[];
  }
  await recordAudit({
    action: "dpdp.self_export",
    entity: "patients",
    entityId: patientId,
    metadata: { tables: Object.keys(records) },
  });
  return {
    format: "bhagwati-health-nexus/patient-export",
    version: 1,
    generated_at: new Date().toISOString(),
    privacy_notice_version: PRIVACY_NOTICE_VERSION,
    note: "Copy of the personal data Bhagwati Hospital holds about you in this system. Keep it private.",
    patient: (patient ?? null) as Record<string, unknown> | null,
    records,
    unavailable,
  };
}

export function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
