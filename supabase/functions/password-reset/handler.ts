// Pure request handler for the `password-reset` Supabase Edge Function.
// No Deno/Node globals here so Vitest can test it; index.ts wires real deps.
// The OTP is created and checked in Postgres (request_password_reset_otp /
// verify_password_reset_otp, service_role only) and only ever leaves the
// server inside the SMS. Responses never reveal whether an account exists.

export interface PasswordResetDeps {
  requestOtp: (mobile: string) => Promise<string | null>;
  verifyOtp: (mobile: string, otp: string) => Promise<string | null>;
  setPassword: (userId: string, password: string) => Promise<void>;
  sendSms: (mobile: string, message: string) => Promise<void>;
  smsConfigured: boolean;
  log?: (message: string) => void;
  messageTemplate?: string;
}

export const GENERIC_REQUEST_MESSAGE =
  "If an account exists for this mobile number, an OTP has been sent by SMS. It is valid for 10 minutes.";
export const INVALID_OTP_MESSAGE = "Invalid or expired OTP. Request a new one if needed.";
export const MIN_PASSWORD_LENGTH = 8;

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "content-type": "application/json; charset=utf-8" },
  });
}

export function normalizeMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export async function handlePasswordReset(
  request: Request,
  deps: PasswordResetDeps,
): Promise<Response> {
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return json(405, { ok: false, error: "Method not allowed" });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.["action"];
  const mobile = normalizeMobile(body?.["mobile"]);
  if (!mobile) return json(400, { ok: false, error: "Enter a valid 10-digit mobile number" });

  if (action === "request") {
    if (!deps.smsConfigured) {
      return json(503, {
        ok: false,
        error: "Password reset by SMS is not available. Please contact the hospital front desk.",
      });
    }
    try {
      const code = await deps.requestOtp(mobile);
      if (code) {
        const template =
          deps.messageTemplate || "Bhagwati Hospital OTP: {otp}. Valid for 10 minutes.";
        await deps.sendSms(mobile, template.replace("{otp}", code));
      }
    } catch (error) {
      // Logged server-side only; the caller gets the same answer either way.
      deps.log?.(
        `password-reset request failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return json(200, { ok: true, message: GENERIC_REQUEST_MESSAGE });
  }

  if (action === "confirm") {
    const otp = typeof body?.["otp"] === "string" ? body["otp"].trim() : "";
    const password = typeof body?.["newPassword"] === "string" ? body["newPassword"] : "";
    if (!/^\d{6}$/.test(otp)) return json(400, { ok: false, error: "Enter the 6-digit OTP" });
    if (password.length < MIN_PASSWORD_LENGTH) {
      return json(400, {
        ok: false,
        error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      });
    }
    try {
      const userId = await deps.verifyOtp(mobile, otp);
      if (!userId) return json(400, { ok: false, error: INVALID_OTP_MESSAGE });
      await deps.setPassword(userId, password);
      return json(200, { ok: true, message: "Password reset successful. Please sign in." });
    } catch (error) {
      deps.log?.(
        `password-reset confirm failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return json(500, {
        ok: false,
        error: "Could not reset the password. Please try again later.",
      });
    }
  }

  return json(400, { ok: false, error: "Unknown action" });
}

// Fast2SMS sender (quick-SMS route). Throws on provider errors.
export function fast2smsSender(apiKey: string, senderId: string, fetchImpl: typeof fetch = fetch) {
  return async (mobile: string, message: string): Promise<void> => {
    const response = await fetchImpl("https://www.fast2sms.com/dev/bulkV2", {
      method: "POST",
      headers: { authorization: apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        route: "q",
        sender_id: senderId,
        message,
        language: "english",
        numbers: mobile,
      }),
    });
    const payload = (await response.json().catch(() => null)) as {
      return?: boolean;
      message?: string[];
    } | null;
    if (!response.ok || payload?.return !== true) {
      throw new Error(payload?.message?.join(" | ") || `SMS provider HTTP ${response.status}`);
    }
  };
}
