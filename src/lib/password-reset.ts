// SEC-2: password reset by SMS OTP. The OTP is created, sent and checked only
// by the `password-reset` Supabase Edge Function (supabase/functions/password-reset);
// the browser never sees or stores it. Local/offline mode has no server, so an
// administrator resets the password there.
import { getSupabaseConnectionConfig, supabase } from "@/integrations/supabase/client";
import { normalizeIndianMobile } from "@/lib/mobile";

export const LOCAL_RESET_MESSAGE =
  "Password reset by SMS needs the hospital server. Please ask the hospital administrator to reset your password.";

export type PasswordResetResult = { ok: boolean; message?: string; error?: string };

async function invoke(body: Record<string, string>): Promise<PasswordResetResult> {
  const { data, error } = await supabase.functions.invoke("password-reset", { body });
  if (error) {
    const context = (error as { context?: unknown }).context;
    const payload =
      context instanceof Response
        ? ((await context.json().catch(() => null)) as { error?: string } | null)
        : null;
    return { ok: false, error: payload?.error || "Could not reach the server. Please try again." };
  }
  const result = (data ?? {}) as { ok?: boolean; message?: string; error?: string };
  return result.ok
    ? { ok: true, ...(result.message ? { message: result.message } : {}) }
    : { ok: false, error: result.error || "Request failed" };
}

export function isPasswordResetAvailable(): boolean {
  return getSupabaseConnectionConfig().mode === "cloud";
}

export async function requestPasswordResetOtp(mobile: string): Promise<PasswordResetResult> {
  const normalized = normalizeIndianMobile(mobile);
  if (!normalized) return { ok: false, error: "Enter a valid 10-digit mobile number" };
  if (!isPasswordResetAvailable()) return { ok: false, error: LOCAL_RESET_MESSAGE };
  return invoke({ action: "request", mobile: normalized });
}

export async function confirmPasswordReset(input: {
  mobile: string;
  otp: string;
  newPassword: string;
}): Promise<PasswordResetResult> {
  const normalized = normalizeIndianMobile(input.mobile);
  if (!normalized) return { ok: false, error: "Enter a valid 10-digit mobile number" };
  if (!isPasswordResetAvailable()) return { ok: false, error: LOCAL_RESET_MESSAGE };
  return invoke({
    action: "confirm",
    mobile: normalized,
    otp: input.otp.trim(),
    newPassword: input.newPassword,
  });
}
