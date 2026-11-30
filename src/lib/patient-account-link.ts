// SEC-1: the only ways a patient login gets attached to a hospital record.
//  1. Front desk (admin roles or receptionist) after checking ID in person.
//  2. The patient, after Supabase Auth has verified their phone by SMS OTP
//     (cloud mode only, behind VITE_PATIENT_PHONE_OTP=true).
// Signup itself never links anything.
import {
  getSupabaseConnectionConfig,
  localFindPatientAccounts,
  localLinkPatientAccount,
  supabase,
  type PatientAccountMatch,
} from "@/integrations/supabase/client";
import { normalizeIndianMobile } from "@/lib/mobile";
import type { AppRole } from "@/lib/roles";

export type { PatientAccountMatch };

export const SIGNUP_PENDING_ACTIVATION_MESSAGE =
  "Account created. To activate it and see your hospital records, visit the Bhagwati Hospital front desk with a photo ID.";

export const PENDING_ACTIVATION_SIGNIN_MESSAGE =
  "This account is not active yet. Please visit the Bhagwati Hospital front desk with a photo ID to activate it.";

export const LINKING_ROLES: readonly AppRole[] = ["super_admin", "owner", "admin", "receptionist"];

export function canLinkPatientAccounts(roles: readonly AppRole[] | null | undefined): boolean {
  return (roles ?? []).some((r) => LINKING_ROLES.includes(r));
}

function isCloud(): boolean {
  return getSupabaseConnectionConfig().mode === "cloud";
}

function rpcError(error: { message?: string } | null | undefined): Error {
  return new Error(error?.message || "Request failed");
}

export async function findPatientAccounts(mobile: string): Promise<PatientAccountMatch[]> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized) throw new Error("Enter a valid 10-digit mobile number");
  if (!isCloud()) return localFindPatientAccounts(normalized);
  const { data, error } = await supabase.rpc("staff_find_patient_accounts", {
    p_mobile: normalized,
  });
  if (error) throw rpcError(error);
  return (data ?? []) as PatientAccountMatch[];
}

export async function linkPatientAccount(input: {
  patientId: string;
  userId: string;
  identityChecked: boolean;
}): Promise<string> {
  if (!input.identityChecked) {
    throw new Error("Confirm that you checked the patient's ID in person");
  }
  if (!isCloud()) return localLinkPatientAccount(input.patientId, input.userId, true);
  const { data, error } = await supabase.rpc("staff_link_patient_account", {
    p_patient_id: input.patientId,
    p_user_id: input.userId,
    p_identity_checked: true,
  });
  if (error) throw rpcError(error);
  return String(data);
}

/** Phone-OTP self-claim needs Supabase Phone auth + an SMS provider (dashboard). */
export function isPhoneOtpClaimEnabled(): boolean {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return isCloud() && env?.["VITE_PATIENT_PHONE_OTP"] === "true";
}

/** Step 1: Supabase sends an SMS OTP to the new phone (type "phone_change"). */
export async function sendPhoneVerificationOtp(mobile: string): Promise<void> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized) throw new Error("Enter a valid 10-digit mobile number");
  const { error } = await supabase.auth.updateUser({ phone: `+91${normalized}` });
  if (error) throw rpcError(error);
}

/** Step 2: verify the OTP; Supabase then sets auth.users.phone_confirmed_at. */
export async function verifyPhoneOtp(mobile: string, token: string): Promise<void> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized) throw new Error("Enter a valid 10-digit mobile number");
  if (!/^\d{6}$/.test(token.trim())) throw new Error("OTP must be 6 digits");
  const { error } = await supabase.auth.verifyOtp({
    phone: `+91${normalized}`,
    token: token.trim(),
    type: "phone_change",
  });
  if (error) throw rpcError(error);
}

/** Step 3: link the single unlinked record on the verified phone (UHID if several). */
export async function claimMyPatientRecord(uhid?: string): Promise<string> {
  if (!isCloud()) throw new Error("Ask the front desk to link your records");
  const { data, error } = await supabase.rpc("claim_my_patient_record", {
    p_uhid: uhid?.trim() || null,
  });
  if (error) throw rpcError(error);
  return String(data);
}
