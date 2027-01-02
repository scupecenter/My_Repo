-- 202701021547_account_recovery_lockout (SEC27-04): account recovery, temporary/permanent lockout and admin unlock,
-- completed on the existing doors instead of a second engine.
-- Mirror: db/sql/202701021547_account_recovery_lockout.sql (kept byte-identical to
-- prisma/migrations/202701021547_account_recovery_lockout/migration.sql).
--
-- What already existed and is kept: the email reset link (0162, one-time, only its SHA-256 stored, the same
-- answer whether or not the account exists, sessions end on completion), the temporary lockout and its
-- settings (4005: lockout.failures / lockout.minutes / lockout.known_ip_days in Settings > Security > Limits),
-- the admin temporary password (idm_reset_local_password), two-factor and its recovery codes, the central
-- notifications unit (notify_emit / notify_admin_ids) and the SMS channel with its provider settings
-- (4038, Settings > Alerts > Outbound; the code is sent through that adapter, never queued in a delivery
-- payload where it would sit in a log).
--
-- What this adds, all of it settings-driven from the same Limits screen (setting ops.limits):
--   recovery.email_enabled / recovery.sms_enabled / recovery.admin_enabled (1, switch)
--   recovery.link_minutes (30, 5..120)          recovery.code_minutes (10, 2..60)
--   recovery.request_ip_limit (10)              recovery.request_identifier_limit (3)
--   recovery.request_window_minutes (60)        recovery.confirm_ip_limit (20)
--   recovery.code_attempts (5, 3..10)           wrong codes that burn the code and count toward the lockout
--   recovery.delay_base_seconds (2)             recovery.delay_max_seconds (60)  progressive delay
--   recovery.require_extra_factor (0, switch)   an enrolled TOTP / recovery code is also required to confirm
--   recovery.notify_admin (1, switch)           System Admins are told when a recovery completes
--   lockout.permanent_failures (0 = off)        consecutive failures that lock until an admin unlocks;
--                                               0, or more than lockout.failures (checked on save)
--   lockout.notify_admin (1, switch)            System Admins are told when an account locks permanently
--
-- Channels: email link (as before), mobile 6-digit code (SMS through the configured channel; only a keyed
-- HMAC of the code, bound to the identifier, is stored), and admin-issued 6-digit code (shown once to the
-- admin, same storage). One active recovery per account: a new issue replaces the old link and code.
-- Self-service stays closed to System Admins, M365, break-glass, suspended and disabled accounts, with the
-- same answer either way; the admin channel is how an admin account is recovered, by another admin.
-- A recovery never clears a lockout and never skips two-factor at the next sign-in. A temporary lock opens
-- by itself when lockout.minutes pass (the known-address rule of 4005 still applies); a permanent lock opens
-- only through idm_unlock_account (another admin, reason, step-up in the API), which also clears a temporary
-- lock early. Completion ends every session and pending sign-in, tells the owner (mail + in-app) and, when
-- the setting is on, the System Admins. Audit rows name the channel and the counts, never a link or a code.

ALTER TABLE public.local_credentials
  ADD COLUMN IF NOT EXISTS recovery_code_hash CHAR(64) CHECK (recovery_code_hash IS NULL OR recovery_code_hash ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS recovery_code_expires_at TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS recovery_code_attempts integer NOT NULL DEFAULT 0 CHECK (recovery_code_attempts >= 0),
  ADD COLUMN IF NOT EXISTS recovery_channel text CHECK (recovery_channel IS NULL OR recovery_channel IN ('email', 'sms', 'admin')),
  ADD COLUMN IF NOT EXISTS lock_permanent boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS local_credentials_recovery_code_hash
  ON public.local_credentials (recovery_code_hash) WHERE recovery_code_hash IS NOT NULL;

-- 1. The catalogue: the sixteen keys at the head of the list (the tail is owned by other migrations).
DO $$
DECLARE d text; p text; n int;
BEGIN
  SELECT pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure) INTO d;
  IF position('recovery.email_enabled' IN d) = 0 THEN
    p := 'jsonb_build_array(';
    n := (length(d) - length(replace(d, p, ''))) / length(p);
    IF n <> 1 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the start of the limit list was not found exactly once (%)', n; END IF;
    d := replace(d, p, p
      || E'\n    jsonb_build_object(''key'', ''recovery.email_enabled'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),'
      || E'\n    jsonb_build_object(''key'', ''recovery.sms_enabled'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),'
      || E'\n    jsonb_build_object(''key'', ''recovery.admin_enabled'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),'
      || E'\n    jsonb_build_object(''key'', ''recovery.link_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 30, ''min'', 5, ''max'', 120),'
      || E'\n    jsonb_build_object(''key'', ''recovery.code_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 10, ''min'', 2, ''max'', 60),'
      || E'\n    jsonb_build_object(''key'', ''recovery.request_ip_limit'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 10, ''min'', 1, ''max'', 100),'
      || E'\n    jsonb_build_object(''key'', ''recovery.request_identifier_limit'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 3, ''min'', 1, ''max'', 20),'
      || E'\n    jsonb_build_object(''key'', ''recovery.request_window_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 60, ''min'', 5, ''max'', 1440),'
      || E'\n    jsonb_build_object(''key'', ''recovery.confirm_ip_limit'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 20, ''min'', 1, ''max'', 200),'
      || E'\n    jsonb_build_object(''key'', ''recovery.code_attempts'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 5, ''min'', 3, ''max'', 10),'
      || E'\n    jsonb_build_object(''key'', ''recovery.delay_base_seconds'', ''group'', ''sessions'', ''unit'', ''seconds'', ''default'', 2, ''min'', 0, ''max'', 60),'
      || E'\n    jsonb_build_object(''key'', ''recovery.delay_max_seconds'', ''group'', ''sessions'', ''unit'', ''seconds'', ''default'', 60, ''min'', 0, ''max'', 3600),'
      || E'\n    jsonb_build_object(''key'', ''recovery.require_extra_factor'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 0, ''min'', 0, ''max'', 1),'
      || E'\n    jsonb_build_object(''key'', ''recovery.notify_admin'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),'
      || E'\n    jsonb_build_object(''key'', ''lockout.permanent_failures'', ''group'', ''sessions'', ''unit'', ''attempts'', ''default'', 0, ''min'', 0, ''max'', 100),'
      || E'\n    jsonb_build_object(''key'', ''lockout.notify_admin'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),');
    EXECUTE d;
  END IF;

  -- Cross rules on save: the longest recovery delay is never shorter than the first, and a permanent lock
  -- threshold is either off or beyond the temporary one (otherwise the temporary lock could never be seen).
  SELECT pg_get_functiondef('public.admin_set_ops_limits(jsonb,text,integer)'::regprocedure) INTO d;
  IF position('recovery.delay_max_seconds' IN d) = 0 THEN
    p := '''The longest wait cannot be shorter than the first wait.'');';
    n := (length(d) - length(replace(d, p, ''))) / length(p);
    IF n <> 1 THEN RAISE EXCEPTION 'admin_set_ops_limits(): the longest-wait rule was not found exactly once (%)', n; END IF;
    d := replace(d, p, p || E'\n  IF coalesce((clean ->> ''recovery.delay_max_seconds'')::int, 60) < coalesce((clean ->> ''recovery.delay_base_seconds'')::int, 2) THEN'
      || E'\n    PERFORM public.wfe_err1(''/values/recovery.delay_max_seconds'', ''invalid'', ''The longest recovery delay cannot be shorter than the first delay.'');'
      || E'\n  END IF;'
      || E'\n  IF coalesce((clean ->> ''lockout.permanent_failures'')::int, 0) > 0'
      || E'\n     AND coalesce((clean ->> ''lockout.permanent_failures'')::int, 0) <= coalesce((clean ->> ''lockout.failures'')::int, 5) THEN'
      || E'\n    PERFORM public.wfe_err1(''/values/lockout.permanent_failures'', ''invalid'', ''Use 0 (off) or a number above the temporary lockout count.'');'
      || E'\n  END IF;');
    EXECUTE d;
  END IF;
END $$;

-- 2. Tell the owner and the System Admins through the central notifications unit. Never a link or a code.
CREATE OR REPLACE FUNCTION public.auth_recovery_notify(p_user uuid, p_event text, p_channel text)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rcpts uuid[]; who text;
BEGIN
  IF to_regprocedure('public.notify_emit(uuid[],text,text,text,text,uuid,integer,text,text,interval)') IS NULL THEN RETURN; END IF;
  SELECT display_name INTO who FROM public.users WHERE id = p_user;
  IF p_event = 'recovery_done' THEN
    PERFORM public.notify_emit(ARRAY[p_user], 'security_notice',
      'Your password was changed by account recovery',
      'Every open session ended. If this was not you, tell a System Admin at once.',
      '/login', NULL, NULL, 'identity');
    IF public.ops_limit('recovery.notify_admin') = 1 AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
      SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u WHERE u <> p_user;
      IF rcpts IS NOT NULL THEN
        PERFORM public.notify_emit(rcpts, 'security_alert',
          'Account recovery completed: ' || coalesce(who, 'a user'),
          'The password was changed through the ' || coalesce(p_channel, 'email') || ' recovery channel and every session ended.',
          '/admin/users', NULL, NULL, 'identity');
      END IF;
    END IF;
  ELSIF p_event = 'locked_permanent' THEN
    PERFORM public.notify_emit(ARRAY[p_user], 'security_notice',
      'Your account is locked',
      'Too many failed attempts. A System Admin must unlock the account.',
      '/login', NULL, NULL, 'identity');
    IF public.ops_limit('lockout.notify_admin') = 1 AND to_regprocedure('public.notify_admin_ids()') IS NOT NULL THEN
      SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u WHERE u <> p_user;
      IF rcpts IS NOT NULL THEN
        PERFORM public.notify_emit(rcpts, 'security_alert',
          'Account locked until an admin unlocks it: ' || coalesce(who, 'a user'),
          'The permanent lockout threshold was reached. Unlock it from the user page when the person is verified.',
          '/admin/users', NULL, NULL, 'identity');
      END IF;
    END IF;
  ELSIF p_event = 'unlocked' THEN
    PERFORM public.notify_emit(ARRAY[p_user], 'security_notice',
      'Your account was unlocked by an administrator',
      'You can sign in again. If you did not ask for this, tell a System Admin at once.',
      '/login', NULL, NULL, 'identity');
  ELSIF p_event = 'admin_issued' THEN
    PERFORM public.notify_emit(ARRAY[p_user], 'security_notice',
      'An administrator issued you a one-time recovery code',
      'It expires soon and works once. If you did not ask for this, tell a System Admin at once.',
      '/forgot-password', NULL, NULL, 'identity');
  END IF;
END $$;

-- 3. Lockout bookkeeping: the count is no longer reset by a temporary lock, so a higher permanent
-- threshold can be reached across lock episodes; a success or an admin unlock resets it. A permanent lock
-- sets locked_until far in the future (every existing locked check keeps working) plus lock_permanent, which the
-- known-address rule must not bypass. Replaces the 009 body as patched by 4005 with the same settings reads.
CREATE OR REPLACE FUNCTION public.auth_local_result(p_user uuid, p_success boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; perm int := public.ops_limit('lockout.permanent_failures');
BEGIN
  IF p_success THEN
    UPDATE public.local_credentials SET failed_count = 0, locked_until = NULL, lock_permanent = false, last_success_at = now() WHERE user_id = p_user;
    UPDATE public.users SET last_login_at = now(), updated_at = now() WHERE id = p_user;
  ELSE
    UPDATE public.local_credentials SET failed_count = failed_count + 1 WHERE user_id = p_user RETURNING failed_count INTO n;
    IF n IS NULL THEN RETURN; END IF;
    IF perm > 0 AND n >= perm THEN
      UPDATE public.local_credentials SET locked_until = timestamptz '2999-01-01 00:00:00+00', lock_permanent = true WHERE user_id = p_user AND NOT lock_permanent;
      IF FOUND THEN
        INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
        VALUES ('account_locked_permanent', 'user', p_user::text, p_user, jsonb_build_object('failed_count', n));
        PERFORM public.auth_recovery_notify(p_user, 'locked_permanent', NULL);
      END IF;
    ELSIF n >= public.ops_limit('lockout.failures') THEN
      -- A wrong password while already locked counts toward a permanent threshold but never extends the lock.
      UPDATE public.local_credentials
         SET locked_until = now() + make_interval(mins => public.ops_limit('lockout.minutes'))
       WHERE user_id = p_user AND NOT lock_permanent AND (locked_until IS NULL OR locked_until <= now());
      IF FOUND THEN
        INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
        VALUES ('local_sign_in_locked', 'user', p_user::text, p_user, jsonb_build_object('failed_count', n));
      END IF;
    END IF;
  END IF;
END $$;

-- Two-factor failures lock the same way (032 as patched by 4005), permanent threshold included.
CREATE OR REPLACE FUNCTION public.auth_totp_note_failure(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n int; perm int := public.ops_limit('lockout.permanent_failures'); newly boolean;
BEGIN
  UPDATE public.user_totp SET failed_count = failed_count + 1 WHERE user_id = p_user RETURNING failed_count INTO n;
  IF n IS NULL THEN RETURN; END IF;
  IF perm > 0 AND n >= perm THEN
    UPDATE public.local_credentials SET locked_until = timestamptz '2999-01-01 00:00:00+00', lock_permanent = true WHERE user_id = p_user AND NOT lock_permanent;
    newly := FOUND;
    UPDATE public.auth_pending SET used_at = now() WHERE user_id = p_user AND used_at IS NULL;
    IF newly THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
      VALUES ('account_locked_permanent', 'user', p_user::text, p_user, jsonb_build_object('via', 'two_factor', 'failed_count', n));
      PERFORM public.auth_recovery_notify(p_user, 'locked_permanent', NULL);
    END IF;
  ELSIF n >= public.ops_limit('lockout.failures') THEN
    UPDATE public.local_credentials
       SET locked_until = now() + make_interval(mins => public.ops_limit('lockout.minutes'))
     WHERE user_id = p_user AND NOT lock_permanent AND (locked_until IS NULL OR locked_until <= now());
    newly := FOUND;
    UPDATE public.auth_pending SET used_at = now() WHERE user_id = p_user AND used_at IS NULL;
    IF newly THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id)
      VALUES ('two_factor_locked', 'user', p_user::text, p_user);
    END IF;
  END IF;
END $$;

-- The sign-in lookup also reports a permanent lock, so the known-address rule never bypasses it.
DROP FUNCTION IF EXISTS public.auth_local_lookup(text);
CREATE FUNCTION public.auth_local_lookup(p_identifier text)
RETURNS TABLE (user_id uuid, password_hash text, must_change boolean, locked_until timestamptz, status "UserStatus", lock_permanent boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, c.password_hash, c.must_change, c.locked_until, u.status, c.lock_permanent
  FROM public.users u JOIN public.local_credentials c ON c.user_id = u.id
  WHERE c.enabled AND NOT u.is_break_glass AND (
        (p_identifier ~ '^[0-9]{4}$' AND u.employee_id = p_identifier)
     OR (position('@' in p_identifier) > 0 AND u.email = lower(btrim(p_identifier)))
     OR (p_identifier ~ '^\+[1-9][0-9]{7,14}$' AND u.phone = p_identifier))
  LIMIT 1
$$;

-- 4. The email link, now settings-driven. Same eligibility and same silence as 0162.
CREATE OR REPLACE FUNCTION public.auth_pwreset_request(p_identifier text, p_hash text, p_ip inet)
RETURNS TABLE (user_id uuid, email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE u record;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'a SHA-256 hash is required' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF public.ops_limit('recovery.email_enabled') <> 1 THEN RETURN; END IF;
  SELECT x.id, x.email AS em, c.reset_requested_at AS asked INTO u
  FROM public.users x JOIN public.local_credentials c ON c.user_id = x.id
  WHERE c.enabled AND NOT x.is_break_glass AND x.deleted_at IS NULL AND x.m365_object_id IS NULL AND x.status = 'active'
    AND NOT coalesce(public.app_user_is_system_admin(x.id), false)
    AND ((p_identifier ~ '^[0-9]{4}$' AND x.employee_id = p_identifier)
      OR (position('@' in p_identifier) > 0 AND x.email = lower(btrim(p_identifier)))
      OR (p_identifier ~ '^\+[1-9][0-9]{7,14}$' AND x.phone = p_identifier))
  LIMIT 1;
  IF NOT FOUND OR NOT public.mail_address_ok(u.em) THEN RETURN; END IF;
  IF u.asked IS NOT NULL AND u.asked > now() - interval '2 minutes' THEN RETURN; END IF;
  UPDATE public.local_credentials
     SET reset_hash = p_hash, reset_requested_at = now(),
         reset_expires_at = now() + make_interval(mins => public.ops_limit('recovery.link_minutes')),
         recovery_code_hash = NULL, recovery_code_expires_at = NULL, recovery_code_attempts = 0,
         recovery_channel = 'email'
   WHERE local_credentials.user_id = u.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
  VALUES ('password_reset_requested', 'user', u.id::text, u.id,
          jsonb_build_object('ip', host(p_ip), 'channel', 'email'));
  RETURN QUERY SELECT u.id, u.em;
END $$;

-- 5. The mobile code. Same eligibility, plus a phone on file; the API sends the code through the SMS
-- channel adapter. No row when nothing matches, the channel is off, or a recovery was issued < 2 minutes ago.
CREATE OR REPLACE FUNCTION public.auth_recovery_request_code(p_identifier text, p_hash text, p_ip inet)
RETURNS TABLE (user_id uuid, phone text, email text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE u record;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'a SHA-256 hash is required' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF public.ops_limit('recovery.sms_enabled') <> 1 THEN RETURN; END IF;
  SELECT x.id, x.phone AS ph, x.email AS em, c.reset_requested_at AS asked INTO u
  FROM public.users x JOIN public.local_credentials c ON c.user_id = x.id
  WHERE c.enabled AND NOT x.is_break_glass AND x.deleted_at IS NULL AND x.m365_object_id IS NULL AND x.status = 'active'
    AND NOT coalesce(public.app_user_is_system_admin(x.id), false)
    AND x.phone ~ '^\+[1-9][0-9]{7,14}$'
    AND ((p_identifier ~ '^[0-9]{4}$' AND x.employee_id = p_identifier)
      OR (position('@' in p_identifier) > 0 AND x.email = lower(btrim(p_identifier)))
      OR (p_identifier ~ '^\+[1-9][0-9]{7,14}$' AND x.phone = p_identifier))
  LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  IF u.asked IS NOT NULL AND u.asked > now() - interval '2 minutes' THEN RETURN; END IF;
  UPDATE public.local_credentials
     SET recovery_code_hash = p_hash,
         recovery_code_expires_at = now() + make_interval(mins => public.ops_limit('recovery.code_minutes')),
         recovery_code_attempts = 0, recovery_channel = 'sms',
         reset_hash = NULL, reset_expires_at = NULL, reset_requested_at = now()
   WHERE local_credentials.user_id = u.id;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
  VALUES ('password_reset_requested', 'user', u.id::text, u.id,
          jsonb_build_object('ip', host(p_ip), 'channel', 'sms'));
  RETURN QUERY SELECT u.id, u.ph, u.em;
END $$;

-- The account behind a valid, unused, unexpired code (what the API needs for the password policy).
CREATE OR REPLACE FUNCTION public.auth_recovery_code_context(p_hash text)
RETURNS TABLE (user_id uuid, email text, employee_id text, phone text, password_hash text, channel text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT u.id, u.email, u.employee_id, u.phone, c.password_hash, c.recovery_channel
  FROM public.local_credentials c JOIN public.users u ON u.id = c.user_id
  WHERE p_hash ~ '^[0-9a-f]{64}$' AND c.recovery_code_hash = p_hash AND c.recovery_code_expires_at > now() AND c.enabled
    AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
$$;

-- A wrong code for an identifier with a live code: count it, burn the code at the attempts limit, and count
-- it toward the lockout like a wrong password. Always silent: the caller learns nothing about the account.
CREATE OR REPLACE FUNCTION public.auth_recovery_code_note_failure(p_identifier text, p_ip inet) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE uid uuid; n int;
BEGIN
  -- grant-gate: public recovery door; it acts only on a live code row for the typed identifier and answers nothing.
  SELECT x.id INTO uid
  FROM public.users x JOIN public.local_credentials c ON c.user_id = x.id
  WHERE c.enabled AND c.recovery_code_hash IS NOT NULL AND c.recovery_code_expires_at > now()
    AND ((p_identifier ~ '^[0-9]{4}$' AND x.employee_id = p_identifier)
      OR (position('@' in p_identifier) > 0 AND x.email = lower(btrim(p_identifier)))
      OR (p_identifier ~ '^\+[1-9][0-9]{7,14}$' AND x.phone = p_identifier))
  LIMIT 1;
  IF uid IS NULL THEN RETURN; END IF;
  UPDATE public.local_credentials SET recovery_code_attempts = recovery_code_attempts + 1
   WHERE user_id = uid RETURNING recovery_code_attempts INTO n;
  IF n >= public.ops_limit('recovery.code_attempts') THEN
    UPDATE public.local_credentials
       SET recovery_code_hash = NULL, recovery_code_expires_at = NULL, recovery_channel = NULL
     WHERE user_id = uid;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
  VALUES ('password_reset_code_failed', 'user', uid::text, uid,
          jsonb_build_object('ip', host(p_ip), 'attempts', n, 'burned', n >= public.ops_limit('recovery.code_attempts')));
  PERFORM public.auth_local_result(uid, false);
END $$;

-- 6. Completion, shared by the link and the code: set once, end every session and pending sign-in, tell the
-- owner and (by setting) the admins, audit the channel. A lockout in force is NOT cleared.
CREATE OR REPLACE FUNCTION public.auth_recovery_finish(p_user uuid, p_channel text, p_ip inet) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE ended int;
BEGIN
  -- grant-gate: internal helper; execute is revoked from sham_app and PUBLIC, only the completion doors call it.
  UPDATE public.user_sessions SET revoked_at = now(), revoked_by = p_user, revoke_reason = 'password_reset_by_' || p_channel
   WHERE user_id = p_user AND revoked_at IS NULL;
  GET DIAGNOSTICS ended = ROW_COUNT;
  UPDATE public.auth_pending SET used_at = now() WHERE user_id = p_user AND used_at IS NULL;
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after)
  VALUES ('password_reset_by_' || p_channel, 'user', p_user::text, p_user,
          jsonb_build_object('ip', host(p_ip), 'channel', p_channel, 'sessions_ended', ended));
  PERFORM public.auth_recovery_notify(p_user, 'recovery_done', p_channel);
  RETURN ended;
END $$;

CREATE OR REPLACE FUNCTION public.auth_pwreset_complete(p_hash text, p_new_hash text, p_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE uid uuid;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_new_hash IS NULL OR p_new_hash NOT LIKE '$argon2id$%' THEN RETURN NULL; END IF;
  UPDATE public.local_credentials c SET password_hash = p_new_hash, must_change = false, set_at = now(), set_by = c.user_id,
         reset_hash = NULL, reset_requested_at = NULL, reset_expires_at = NULL,
         recovery_code_hash = NULL, recovery_code_expires_at = NULL, recovery_code_attempts = 0, recovery_channel = NULL
  FROM public.users u
  WHERE c.reset_hash = p_hash AND c.reset_expires_at > now() AND c.enabled AND u.id = c.user_id
    AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  RETURNING c.user_id INTO uid;
  IF uid IS NULL THEN RETURN NULL; END IF;
  PERFORM public.auth_recovery_finish(uid, 'email', p_ip);
  RETURN uid;
END $$;

CREATE OR REPLACE FUNCTION public.auth_recovery_complete_code(p_hash text, p_new_hash text, p_ip inet) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE uid uuid; ch text;
BEGIN
  -- grant-gate: public recovery door; possession of the one-time code (its keyed hash) is the credential, checked below.
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_new_hash IS NULL OR p_new_hash NOT LIKE '$argon2id$%' THEN RETURN NULL; END IF;
  SELECT c.recovery_channel INTO ch FROM public.local_credentials c
   WHERE c.recovery_code_hash = p_hash AND c.recovery_code_expires_at > now();
  UPDATE public.local_credentials c SET password_hash = p_new_hash, must_change = false, set_at = now(), set_by = c.user_id,
         reset_hash = NULL, reset_requested_at = NULL, reset_expires_at = NULL,
         recovery_code_hash = NULL, recovery_code_expires_at = NULL, recovery_code_attempts = 0, recovery_channel = NULL
  FROM public.users u
  WHERE c.recovery_code_hash = p_hash AND c.recovery_code_expires_at > now() AND c.enabled AND u.id = c.user_id
    AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  RETURNING c.user_id INTO uid;
  IF uid IS NULL THEN RETURN NULL; END IF;
  PERFORM public.auth_recovery_finish(uid, coalesce(ch, 'sms'), p_ip);
  RETURN uid;
END $$;

-- 7. The admin channel: another admin issues a one-time code (shown once by the API, only its keyed hash
-- stored). Same actor rules as idm_reset_local_password; the target may be a System Admin.
CREATE OR REPLACE FUNCTION public.auth_recovery_admin_issue(p_user uuid, p_hash text, p_reason text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.idm_actor('users', 'edit'); until timestamptz;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  PERFORM public.idm_need_global('users', 'edit');
  IF public.ops_limit('recovery.admin_enabled') <> 1 THEN
    RAISE EXCEPTION 'the admin recovery channel is off in Settings' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'a SHA-256 hash is required' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_user = a THEN RAISE EXCEPTION 'another admin must issue your recovery code' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_assert_user_change_allowed(p_user);
  IF NOT EXISTS (SELECT 1 FROM public.users x JOIN public.local_credentials c ON c.user_id = x.id
                  WHERE x.id = p_user AND NOT x.is_break_glass AND x.deleted_at IS NULL AND x.status = 'active' AND c.enabled) THEN
    RAISE EXCEPTION 'user not found';
  END IF;
  IF NOT public.app_actor_is_system_admin() THEN
    IF EXISTS (SELECT 1 FROM public.user_role_assignments r WHERE r.user_id = p_user AND (r.valid_to IS NULL OR r.valid_to > now())) THEN
      RAISE EXCEPTION 'this user holds assignments: System Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND m365_object_id IS NOT NULL) THEN
      RAISE EXCEPTION 'this user signs in with Microsoft 365: System Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  until := now() + make_interval(mins => public.ops_limit('recovery.code_minutes'));
  UPDATE public.local_credentials
     SET recovery_code_hash = p_hash, recovery_code_expires_at = until, recovery_code_attempts = 0,
         recovery_channel = 'admin', reset_hash = NULL, reset_expires_at = NULL, reset_requested_at = now()
   WHERE user_id = p_user;
  PERFORM public.idm_audit('account_recovery_admin_issued', 'user', p_user::text, NULL,
    jsonb_build_object('channel', 'admin', 'expires_at', until), p_reason);
  PERFORM public.auth_recovery_notify(p_user, 'admin_issued', 'admin');
  RETURN until;
END $$;

-- 8. Admin unlock: clears a temporary lock early and a permanent lock, resets both failure counters.
-- Another admin only, with a reason; the owner is told. Returns what was cleared.
CREATE OR REPLACE FUNCTION public.idm_unlock_account(p_user uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.idm_actor('users', 'edit'); was_temp boolean; was_perm boolean;
BEGIN
  PERFORM public.idm_need_reason(p_reason);
  PERFORM public.idm_need_global('users', 'edit');
  IF p_user = a THEN RAISE EXCEPTION 'another admin must unlock your account' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.idm_assert_user_change_allowed(p_user);
  SELECT (locked_until IS NOT NULL AND locked_until > now() AND NOT lock_permanent), lock_permanent
    INTO was_temp, was_perm
  FROM public.local_credentials WHERE user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'user not found'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user AND NOT is_break_glass AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'user not found';
  END IF;
  UPDATE public.local_credentials SET failed_count = 0, locked_until = NULL, lock_permanent = false WHERE user_id = p_user;
  UPDATE public.user_totp SET failed_count = 0 WHERE user_id = p_user;
  PERFORM public.idm_audit('account_unlocked', 'user', p_user::text, NULL,
    jsonb_build_object('was_temporary', coalesce(was_temp, false), 'was_permanent', coalesce(was_perm, false)), p_reason);
  PERFORM public.auth_recovery_notify(p_user, 'unlocked', NULL);
  RETURN jsonb_build_object('unlocked', true, 'was_temporary', coalesce(was_temp, false),
                            'was_permanent', coalesce(was_perm, false));
END $$;

-- 9. The SMS channel config for one recovery code, only while the channel and the master switch are on.
-- The encrypted key goes to the API adapter only, exactly as outbound_claim_channels hands it to the worker;
-- the code itself is never queued in a delivery payload or a log.
CREATE OR REPLACE FUNCTION public.auth_recovery_sms_config()
RETURNS TABLE (provider text, sender text, secret_enc text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.provider, c.sender, c.secret_enc
  FROM public.outbound_channels c
  WHERE c.channel = 'sms' AND c.enabled AND c.secret_enc IS NOT NULL AND c.sender <> ''
    AND public.outbound_enabled_now()
$$;

-- Ownership and grants: identity doors to pmis_identity_owner, the SMS config to sham_definer (the owner
-- that may read outbound_channels), execute for sham_app only.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'auth_recovery_notify(uuid,text,text)', 'auth_local_result(uuid,boolean)', 'auth_totp_note_failure(uuid)',
    'auth_local_lookup(text)', 'auth_pwreset_request(text,text,inet)', 'auth_recovery_request_code(text,text,inet)',
    'auth_recovery_code_context(text)', 'auth_recovery_code_note_failure(text,inet)',
    'auth_recovery_finish(uuid,text,inet)', 'auth_pwreset_complete(text,text,inet)',
    'auth_recovery_complete_code(text,text,inet)', 'auth_recovery_admin_issue(uuid,text,text)',
    'idm_unlock_account(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  EXECUTE 'ALTER FUNCTION auth_recovery_sms_config() OWNER TO sham_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION auth_recovery_sms_config() FROM PUBLIC';
  -- The two helpers are called by the other doors, never by the app directly.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION auth_recovery_notify(uuid,text,text) FROM sham_app';
    EXECUTE 'REVOKE ALL ON FUNCTION auth_recovery_finish(uuid,text,inet) FROM sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'auth_local_result(uuid,boolean)', 'auth_totp_note_failure(uuid)', 'auth_local_lookup(text)',
      'auth_pwreset_request(text,text,inet)', 'auth_recovery_request_code(text,text,inet)',
      'auth_recovery_code_context(text)', 'auth_recovery_code_note_failure(text,inet)',
      'auth_pwreset_complete(text,text,inet)', 'auth_recovery_complete_code(text,text,inet)',
      'auth_recovery_admin_issue(uuid,text,text)', 'idm_unlock_account(uuid,text)',
      'auth_recovery_sms_config()'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('account_recovery_lockout_applied', 'workflow', NULL,
        jsonb_build_object('migration', 12310, 'setting', 'ops.limits',
          'channels', jsonb_build_array('email', 'sms', 'admin')),
        'SEC27-04: account recovery channels, progressive delay, permanent lockout and admin unlock (migration 12310).');
