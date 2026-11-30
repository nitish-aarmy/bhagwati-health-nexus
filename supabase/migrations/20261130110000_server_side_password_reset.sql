-- ============================================================================
-- SEC-2: server-side password-reset OTP.
-- Before: the browser generated the OTP, kept it in plaintext, POSTed it to an
-- open /api/sms/otp relay and showed it in a toast when SMS failed.
-- Now: codes are created and checked only here, callable only by service_role
-- (the `password-reset` edge function). Only a salted SHA-256 hash is stored.
-- ============================================================================

ALTER TABLE public.password_reset_otps ALTER COLUMN otp DROP NOT NULL;
ALTER TABLE public.password_reset_otps ADD COLUMN IF NOT EXISTS otp_hash TEXT;
-- Retire any plaintext codes created by the old flow.
UPDATE public.password_reset_otps SET otp = NULL, used = true WHERE otp IS NOT NULL;
CREATE INDEX IF NOT EXISTS password_reset_otps_created_idx ON public.password_reset_otps (created_at);
REVOKE ALL ON public.password_reset_otps FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public._password_reset_hash(_id UUID, _code TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(_id::text || ':' || _code, 'UTF8')), 'hex');
$$;

-- Accounts resettable by mobile: the mobile-alias login (m<mobile>@patient.local)
-- or an auth user whose phone is confirmed. Ambiguous matches -> none.
CREATE OR REPLACE FUNCTION public._password_reset_user_for_mobile(_mobile TEXT)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  WITH m AS (
    SELECT DISTINCT u.id FROM auth.users u
    WHERE lower(u.email) = 'm' || _mobile || '@patient.local'
       OR (u.phone_confirmed_at IS NOT NULL AND public.normalize_in_mobile(u.phone) = _mobile)
  )
  SELECT id FROM m WHERE (SELECT count(*) FROM m) = 1;
$$;

-- Returns a fresh 6-digit code to SMS, or NULL (no account / rate limited).
-- The caller must not reveal which: answer the user the same way either way.
CREATE OR REPLACE FUNCTION public.request_password_reset_otp(p_mobile TEXT)
RETURNS TEXT LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mobile TEXT := public.normalize_in_mobile(p_mobile);
  v_user UUID;
  v_id UUID := gen_random_uuid();
  v_code TEXT;
BEGIN
  IF v_mobile IS NULL THEN RETURN NULL; END IF;

  -- Per-mobile: max 1 per 60 s and 3 per 15 min. Global: 300 per hour (SMS cost cap).
  IF EXISTS (SELECT 1 FROM password_reset_otps WHERE mobile = v_mobile AND created_at > now() - interval '60 seconds')
     OR (SELECT count(*) FROM password_reset_otps WHERE mobile = v_mobile AND created_at > now() - interval '15 minutes') >= 3
     OR (SELECT count(*) FROM password_reset_otps WHERE created_at > now() - interval '1 hour') >= 300 THEN
    RETURN NULL;
  END IF;

  v_user := public._password_reset_user_for_mobile(v_mobile);
  -- Log the attempt even without an account so the rate limit also covers probing.
  -- gen_random_uuid() uses the server's strong random source.
  v_code := lpad(((('x' || '00000000' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(64)::bigint) % 1000000)::text, 6, '0');

  UPDATE password_reset_otps SET used = true WHERE mobile = v_mobile AND NOT used;
  INSERT INTO password_reset_otps (id, user_id, mobile, otp, otp_hash, expires_at, used)
  VALUES (v_id, v_user, v_mobile, NULL, public._password_reset_hash(v_id, v_code),
          now() + interval '10 minutes', v_user IS NULL);

  DELETE FROM password_reset_otps WHERE created_at < now() - interval '7 days';
  RETURN CASE WHEN v_user IS NULL THEN NULL ELSE v_code END;
END; $$;

-- Checks a code. Returns the user id once (code is then spent) or NULL.
-- 5 wrong tries burn the code.
CREATE OR REPLACE FUNCTION public.verify_password_reset_otp(p_mobile TEXT, p_otp TEXT)
RETURNS UUID LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mobile TEXT := public.normalize_in_mobile(p_mobile);
  r password_reset_otps%ROWTYPE;
BEGIN
  IF v_mobile IS NULL OR p_otp IS NULL OR p_otp !~ '^[0-9]{6}$' THEN RETURN NULL; END IF;
  SELECT * INTO r FROM password_reset_otps
  WHERE mobile = v_mobile AND NOT used AND expires_at > now() AND user_id IS NOT NULL
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF r.otp_hash = public._password_reset_hash(r.id, p_otp) THEN
    UPDATE password_reset_otps SET used = true WHERE id = r.id;
    INSERT INTO audit_logs (actor_id, action, entity, entity_id, metadata)
    VALUES (r.user_id, 'password_reset_otp_verified', 'auth.users', r.user_id::text, jsonb_build_object('mobile_last4', right(v_mobile, 4)));
    RETURN r.user_id;
  END IF;

  UPDATE password_reset_otps SET attempts = attempts + 1, used = (attempts + 1 >= 5) WHERE id = r.id;
  RETURN NULL;
END; $$;

REVOKE ALL ON FUNCTION public._password_reset_hash(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._password_reset_user_for_mobile(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.request_password_reset_otp(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_password_reset_otp(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_password_reset_otp(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_password_reset_otp(TEXT, TEXT) TO service_role;
