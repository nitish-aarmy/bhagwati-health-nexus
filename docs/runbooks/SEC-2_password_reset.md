# SEC-2 — Server-side password-reset OTP

**Migration:** `supabase/migrations/20261130110000_server_side_password_reset.sql`
**Edge function:** `supabase/functions/password-reset/` (`index.ts` Deno entry, `handler.ts` pure logic)
**Client:** `src/lib/password-reset.ts`, used by the Reset Password tab in `src/routes/auth.tsx`
**Tests:** `supabase/tests/30_password_reset.test.sql` (24 checks), `src/test/password-reset.test.ts` (10)

## What changed

- Removed: browser-side OTP generation/check (`requestPasswordResetOtpByMobile`, `resetPasswordWithMobileOtp`, `Math.random` codes in localStorage), the on-screen "Demo OTP" toasts, and the open `/api/sms/otp` endpoint (dev server + `src/server.ts`) that let anyone send any text to any number via the hospital's Fast2SMS account.
- New SQL (service_role only): `request_password_reset_otp(mobile)` returns a 6-digit code from the server's strong RNG, stores only a salted SHA-256 hash, 10-minute expiry, invalidates older codes, rate-limits (1/60 s and 3/15 min per mobile, 300/hour global); `verify_password_reset_otp(mobile, otp)` single-use, 5 wrong tries burn the code, audited. Old plaintext rows are retired.
- Accounts resettable by mobile: the mobile-alias login (`m<mobile>@patient.local`) or a user whose Supabase Auth phone is confirmed. Staff with email logins use Supabase email reset or an admin.
- Edge function answers the same for known and unknown numbers (no account enumeration), never returns the code, and refuses (503) when SMS isn't configured instead of falling back to a demo code.
- Offline/local mode: no reset by SMS; the screen tells the user to ask an administrator.

## Owner steps (Supabase)

1. Apply the migration after SEC-1 and SEC-5.
2. Install the Supabase CLI (free) and deploy: `supabase functions deploy password-reset --project-ref <ref>`.
3. Set secrets (never in `.env` / the app): `supabase secrets set FAST2SMS_API_KEY=... FAST2SMS_SENDER_ID=BHHOSP` and optionally `FAST2SMS_OTP_MESSAGE="Bhagwati Hospital OTP: {otp}. Valid for 10 minutes."` (must match your DLT-approved template).
4. Remove `FAST2SMS_API_KEY` / `VITE_FAST2SMS_*` from any web/Electron env file: `VITE_*` values are shipped to every browser.
5. Smoke test with a test patient number: request OTP → SMS arrives → reset → sign in. Check `audit_logs` for `password_reset_otp_verified`.
