// Supabase Edge Function: password-reset (Deno). Deploy:
//   supabase functions deploy password-reset
//   supabase secrets set FAST2SMS_API_KEY=... [FAST2SMS_SENDER_ID=BHHOSP] [FAST2SMS_OTP_MESSAGE="... {otp} ..."]
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
// The service role key stays here; it must never be put in the web/Electron app.
import { createClient } from "jsr:@supabase/supabase-js@2";

import { fast2smsSender, handlePasswordReset } from "./handler.ts";

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const admin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);
const smsKey = Deno.env.get("FAST2SMS_API_KEY") ?? "";

Deno.serve((request) =>
  handlePasswordReset(request, {
    smsConfigured: smsKey.length > 0,
    messageTemplate: Deno.env.get("FAST2SMS_OTP_MESSAGE") ?? "",
    sendSms: fast2smsSender(smsKey, Deno.env.get("FAST2SMS_SENDER_ID") ?? "BHHOSP"),
    log: (message) => console.error(message),
    requestOtp: async (mobile) => {
      const { data, error } = await admin.rpc("request_password_reset_otp", { p_mobile: mobile });
      if (error) throw new Error(error.message);
      return (data as string | null) ?? null;
    },
    verifyOtp: async (mobile, otp) => {
      const { data, error } = await admin.rpc("verify_password_reset_otp", {
        p_mobile: mobile,
        p_otp: otp,
      });
      if (error) throw new Error(error.message);
      return (data as string | null) ?? null;
    },
    setPassword: async (userId, password) => {
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) throw new Error(error.message);
    },
  }),
);
