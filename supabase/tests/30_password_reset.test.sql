-- SQL tests for SEC-2 (server-side password-reset OTP). LOCAL PostgreSQL only.
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

INSERT INTO auth.users (id, email, email_confirmed_at, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'm9855555555@patient.local', now(), '{"full_name":"Reset Me","mobile":"9855555555"}');
INSERT INTO auth.users (id, email, email_confirmed_at, phone, phone_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000f2', 'staff-phone@bhagwati.test', now(), '919866666666', now()),
  ('00000000-0000-0000-0000-0000000000f3', 'unconfirmed@bhagwati.test', now(), '919877777777', NULL);

-- Access: only service_role may call the functions or touch the table.
BEGIN; SET LOCAL ROLE anon;
SELECT tests.expect_error($$SELECT public.request_password_reset_otp('9855555555')$$, '42501', 'anon cannot request OTP via SQL');
SELECT tests.expect_error($$SELECT public.verify_password_reset_otp('9855555555','123456')$$, '42501', 'anon cannot verify OTP via SQL');
SELECT tests.expect_error($$SELECT * FROM public.password_reset_otps$$, '42501', 'anon cannot read OTP table');
ROLLBACK;
BEGIN; SELECT tests.as_user('00000000-0000-0000-0000-0000000000f1');
SELECT tests.expect_error($$SELECT public.request_password_reset_otp('9855555555')$$, '42501', 'signed-in user cannot request OTP via SQL');
SELECT tests.expect_error($$SELECT * FROM public.password_reset_otps$$, '42501', 'signed-in user cannot read OTP table');
ROLLBACK;

-- Happy path as service_role (what the edge function does).
SET ROLE service_role;
SELECT public.request_password_reset_otp('+91 98555 55555') AS code1 \gset
SELECT tests.ok(:'code1' ~ '^[0-9]{6}$', 'request returns a 6-digit code for a mobile-alias account');
SELECT tests.ok((SELECT otp IS NULL AND otp_hash IS NOT NULL AND otp_hash <> :'code1' FROM public.password_reset_otps WHERE mobile = '9855555555' ORDER BY created_at DESC LIMIT 1), 'only a hash is stored, never the code');
SELECT tests.ok(public.request_password_reset_otp('9855555555') IS NULL, 'second request within 60 s is rate-limited');
SELECT tests.ok(public.verify_password_reset_otp('9855555555', '12345') IS NULL, 'malformed code rejected');
SELECT tests.ok(public.verify_password_reset_otp('9855555555', lpad(((:'code1'::int + 1) % 1000000)::text, 6, '0')) IS NULL, 'wrong code rejected');
SELECT tests.ok(public.verify_password_reset_otp('9855555555', :'code1') = '00000000-0000-0000-0000-0000000000f1', 'right code returns the user id');
SELECT tests.ok(public.verify_password_reset_otp('9855555555', :'code1') IS NULL, 'code is single-use');
RESET ROLE;
SELECT tests.ok(EXISTS (SELECT 1 FROM public.audit_logs WHERE action = 'password_reset_otp_verified' AND actor_id = '00000000-0000-0000-0000-0000000000f1'), 'successful verification is audited');

-- Brute force: 5 wrong tries burn the code.
DELETE FROM public.password_reset_otps;
SET ROLE service_role;
SELECT public.request_password_reset_otp('9855555555') AS code2 \gset
SELECT count(*) FROM (SELECT public.verify_password_reset_otp('9855555555', lpad(((:'code2'::int + g) % 1000000)::text, 6, '0')) FROM generate_series(1,5) g) x \gset
SELECT tests.ok(public.verify_password_reset_otp('9855555555', :'code2') IS NULL, 'code burned after 5 wrong attempts');

-- Expiry.
DELETE FROM public.password_reset_otps;
SELECT public.request_password_reset_otp('9855555555') AS code3 \gset
RESET ROLE;
UPDATE public.password_reset_otps SET expires_at = now() - interval '1 second';
SET ROLE service_role;
SELECT tests.ok(public.verify_password_reset_otp('9855555555', :'code3') IS NULL, 'expired code rejected');

-- New request invalidates the previous code.
RESET ROLE; DELETE FROM public.password_reset_otps; SET ROLE service_role;
SELECT public.request_password_reset_otp('9855555555') AS old_code \gset
RESET ROLE; UPDATE public.password_reset_otps SET created_at = now() - interval '2 minutes'; SET ROLE service_role;
SELECT public.request_password_reset_otp('9855555555') AS new_code \gset
SELECT tests.ok(:'old_code' = :'new_code' OR public.verify_password_reset_otp('9855555555', :'old_code') IS NULL, 'older code invalid after a new request');
SELECT tests.ok(public.verify_password_reset_otp('9855555555', :'new_code') IS NOT NULL, 'newest code works');

-- 3 per 15 minutes.
RESET ROLE; DELETE FROM public.password_reset_otps;
INSERT INTO public.password_reset_otps (mobile, expires_at, used, created_at)
SELECT '9855555555', now(), true, now() - (g || ' minutes')::interval FROM generate_series(2,4) g;
SET ROLE service_role;
SELECT tests.ok(public.request_password_reset_otp('9855555555') IS NULL, '4th request in 15 min is rate-limited');

-- Account matching: confirmed phone yes, unconfirmed phone / unknown no, without revealing which.
SELECT tests.ok(public.request_password_reset_otp('9866666666') IS NOT NULL, 'confirmed auth phone can reset');
SELECT tests.ok(public.request_password_reset_otp('9877777777') IS NULL, 'unconfirmed auth phone cannot reset');
SELECT tests.ok(public.request_password_reset_otp('9888888888') IS NULL, 'unknown mobile gets nothing');
SELECT tests.ok(public.request_password_reset_otp('9888888888') IS NULL, 'unknown mobile probing is rate-limited too');
SELECT tests.ok(public.request_password_reset_otp('abc') IS NULL, 'invalid mobile gets nothing');
RESET ROLE;
SELECT tests.ok((SELECT count(*) FROM public.password_reset_otps WHERE mobile = '9888888888') = 1, 'probe logged once for rate limiting, with no user');

SELECT 'ALL PASSWORD-RESET SQL TESTS PASSED';
