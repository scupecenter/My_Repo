-- 4007_session_cookie_policy: SEC27-20261221-03, complete session-cookie and session-lifecycle policy.
-- Mirror: db/sql/4007_session_cookie_policy.sql (kept identical to
-- prisma/migrations/4007_session_cookie_policy/migration.sql).
--
-- Settings > Security > Limits gains the full cookie/session policy in the existing ops.limits catalogue
-- (one place, System Admin + reason + step-up + If-Match + audit already enforced by admin_set_ops_limits).
-- Guardrails that a setting can never weaken: HttpOnly always, no Domain (host-only), SameSite=None and
-- Partitioned always force Secure, deployment Secure is never downgraded, and __Host- only with Secure/Path=/.
-- Remember-me gets independent idle/absolute deadlines; concurrent limits are per user and per device;
-- optional IP/fingerprint binding can monitor, revoke, or step-up-challenge; privilege withdrawal revokes
-- affected sessions by trigger; session creation/ending/binding/limit/privilege events are security-logged.

-- 1. Catalogue entries (accumulating function: patch in place, anchored before stepup.seconds).
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''stepup.seconds''';
  entries text := E'jsonb_build_object(''key'', ''session.cookie_same_site'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_secure_required'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_http_only'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 1, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_host_prefix'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_path_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_domain_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 0),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_partitioned'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_priority'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_max_age_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 3),\n    '
    || E'jsonb_build_object(''key'', ''session.cookie_clear_legacy'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_enabled'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_default'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_idle_hours'', ''group'', ''sessions'', ''unit'', ''hours'', ''default'', 24, ''min'', 1, ''max'', 720),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_absolute_hours'', ''group'', ''sessions'', ''unit'', ''hours'', ''default'', 168, ''min'', 1, ''max'', 2160),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_require_mfa'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.remember_persistent_cookie'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.max_per_user'', ''group'', ''sessions'', ''unit'', ''sessions'', ''default'', 0, ''min'', 0, ''max'', 100),\n    '
    || E'jsonb_build_object(''key'', ''session.max_per_device'', ''group'', ''sessions'', ''unit'', ''sessions'', ''default'', 0, ''min'', 0, ''max'', 100),\n    '
    || E'jsonb_build_object(''key'', ''session.concurrent_action'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.concurrent_count_remembered'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_ip_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_fingerprint_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 2, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_mismatch_action'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_update_on_stepup'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.binding_grace_minutes'', ''group'', ''sessions'', ''unit'', ''minutes'', ''default'', 0, ''min'', 0, ''max'', 1440),\n    '
    || E'jsonb_build_object(''key'', ''session.privilege_revoke_mode'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 2),\n    '
    || E'jsonb_build_object(''key'', ''session.privilege_clear_stepup'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.privilege_include_grants'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 0, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.policy_apply_existing'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_create'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 1, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_end'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 1, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_binding'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_privilege'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_limit'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    '
    || E'jsonb_build_object(''key'', ''session.audit_detail_level'', ''group'', ''sessions'', ''unit'', ''mode'', ''default'', 1, ''min'', 0, ''max'', 1),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('session.cookie_same_site' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): stepup anchor not found'; END IF;
  EXECUTE replace(d, anchor, entries || anchor);
END $$;

-- Cross-field rules for the policy, enforced on the stored setting itself so no writer can bypass them.
CREATE OR REPLACE FUNCTION session_policy_validate_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE v jsonb := coalesce(NEW.value, '{}'::jsonb);
  val int;
BEGIN
  IF NEW.key <> 'ops.limits' THEN RETURN NEW; END IF;
  IF coalesce((v ->> 'session.remember_absolute_hours')::int, 168) < coalesce((v ->> 'session.remember_idle_hours')::int, 24) THEN
    PERFORM public.wfe_err1('/values/session.remember_absolute_hours', 'invalid', 'The remembered session length cannot be shorter than its idle limit.');
  END IF;
  IF coalesce((v ->> 'session.cookie_partitioned')::int, 0) = 1 AND coalesce((v ->> 'session.cookie_same_site')::int, 0) <> 2 THEN
    PERFORM public.wfe_err1('/values/session.cookie_partitioned', 'invalid', 'A partitioned cookie needs SameSite=None.');
  END IF;
  IF coalesce((v ->> 'session.cookie_host_prefix')::int, 1) = 1 AND coalesce((v ->> 'session.cookie_path_mode')::int, 0) <> 0 THEN
    PERFORM public.wfe_err1('/values/session.cookie_path_mode', 'invalid', 'The __Host- prefix needs Path=/. Turn the prefix off to use Path=/api.');
  END IF;
  IF coalesce((v ->> 'session.remember_default')::int, 0) = 1 AND coalesce((v ->> 'session.remember_enabled')::int, 1) <> 1 THEN
    PERFORM public.wfe_err1('/values/session.remember_default', 'invalid', 'Remember-me cannot be the default while it is disabled.');
  END IF;
  IF coalesce((v ->> 'session.binding_mode')::int, 1) = 2
     AND coalesce((v ->> 'session.binding_ip_mode')::int, 1) = 0
     AND coalesce((v ->> 'session.binding_fingerprint_mode')::int, 2) = 0 THEN
    PERFORM public.wfe_err1('/values/session.binding_mode', 'invalid', 'Enforced binding needs IP binding, fingerprint binding, or both.');
  END IF;
  val := coalesce((v ->> 'session.max_per_user')::int, 0);
  IF val > 0 AND coalesce((v ->> 'session.max_per_device')::int, 0) > val THEN
    PERFORM public.wfe_err1('/values/session.max_per_device', 'invalid', 'The per-device session limit cannot exceed the per-user limit.');
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS session_policy_validate_settings ON settings;
CREATE TRIGGER session_policy_validate_settings BEFORE INSERT OR UPDATE OF value ON settings
  FOR EACH ROW WHEN (NEW.key = 'ops.limits') EXECUTE FUNCTION session_policy_validate_settings();

-- 2. Session policy snapshot + binding state. Only hashes/keys are stored, never a raw fingerprint.
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS remember_me boolean NOT NULL DEFAULT false;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS idle_hours integer NOT NULL DEFAULT 1;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_fingerprint_hash text;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS device_key text;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS bound_ip_key text;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_mode text NOT NULL DEFAULT 'monitor';
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_ip_mode integer NOT NULL DEFAULT 1;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_fingerprint_mode integer NOT NULL DEFAULT 2;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_mismatch_action integer NOT NULL DEFAULT 0;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_challenged_at timestamptz;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_last_mismatch_key text;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS binding_last_audit_at timestamptz;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS privilege_epoch bigint NOT NULL DEFAULT 0;
ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS policy_applied_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_sessions_idle_hours_check') THEN
    ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_idle_hours_check CHECK (idle_hours BETWEEN 1 AND 2160);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_sessions_fingerprint_check') THEN
    ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_fingerprint_check CHECK (device_fingerprint_hash IS NULL OR device_fingerprint_hash ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_sessions_binding_mode_check') THEN
    ALTER TABLE user_sessions ADD CONSTRAINT user_sessions_binding_mode_check CHECK (binding_mode IN ('off', 'monitor', 'enforce'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS user_sessions_user_live_created ON user_sessions (user_id, created_at) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS user_sessions_user_device_live ON user_sessions (user_id, device_key, created_at) WHERE revoked_at IS NULL;

ALTER TABLE auth_pending ADD COLUMN IF NOT EXISTS remember_me boolean NOT NULL DEFAULT false;
ALTER TABLE auth_device_challenge ADD COLUMN IF NOT EXISTS remember_me boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS user_privilege_epochs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  epoch bigint NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_source text
);
REVOKE ALL ON user_privilege_epochs FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_identity_owner') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON user_privilege_epochs TO pmis_identity_owner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON user_privilege_epochs TO pmis_reset_owner;
  END IF;
END $$;
-- Data reset classification: identity/session state is kept with user_sessions.
DO $$ DECLARE def text; BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''user_privilege_epochs''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: keep anchor not found'; END IF;
    def := substring(def FROM 1 FOR position('''user_sessions''' IN def) + length('''user_sessions''') - 1)
        || ', ''user_privilege_epochs''' || substring(def FROM position('''user_sessions''' IN def) + length('''user_sessions'''));
    EXECUTE def;
  END IF;
END $$;

-- 3. Security-log events for the whole session lifecycle. Patch the live constraint in place so
-- events added by other carriers (in any merge order) are preserved; append only what is missing.
DO $$
DECLARE def text; ev text; missing text := '';
BEGIN
  SELECT pg_get_constraintdef(oid) INTO def FROM pg_constraint
   WHERE conname = 'security_log_event_check' AND conrelid = 'public.security_log'::regclass;
  IF def IS NULL THEN RAISE EXCEPTION 'security_log_event_check not found'; END IF;
  FOREACH ev IN ARRAY ARRAY['session_created','session_binding_mismatch','session_limit_reached','privilege_sessions_revoked'] LOOP
    IF position('''' || ev || '''' IN def) = 0 THEN missing := missing || ', ''' || ev || ''''; END IF;
  END LOOP;
  IF missing <> '' THEN
    def := regexp_replace(def, '\)\s*$', missing || ')');
    EXECUTE 'ALTER TABLE public.security_log DROP CONSTRAINT security_log_event_check';
    EXECUTE 'ALTER TABLE public.security_log ADD CONSTRAINT security_log_event_check ' || def;
  END IF;
END $$;

-- Remember-me choice carried through every pending sign-in door (2FA, passkey, enrolment, device code).
CREATE OR REPLACE FUNCTION auth_pending_set_remember(p_token_hash text, p_user uuid, p_remember boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_user() IS DISTINCT FROM p_user THEN RAISE EXCEPTION 'only your own pending sign-in' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.auth_pending SET remember_me = coalesce(p_remember, false)
   WHERE token_hash = p_token_hash AND user_id = p_user AND used_at IS NULL AND expires_at > now();
  RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION auth_pending_remember(p_token_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT remember_me FROM public.auth_pending WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()), false)
$$;
CREATE OR REPLACE FUNCTION auth_device_challenge_set_remember(p_token_hash text, p_user uuid, p_remember boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_user() IS DISTINCT FROM p_user THEN RAISE EXCEPTION 'only your own pending sign-in' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.auth_device_challenge SET remember_me = coalesce(p_remember, false)
   WHERE token_hash = p_token_hash AND user_id = p_user AND used_at IS NULL AND expires_at > now();
  RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION auth_device_challenge_remember(p_token_hash text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT remember_me FROM public.auth_device_challenge WHERE token_hash = p_token_hash AND used_at IS NULL AND expires_at > now()), false)
$$;

-- Apply the policy to a just-created session, in the sign-in transaction. Concurrent limits are judged
-- under a per-user advisory lock so parallel sign-ins cannot both slip past a cap.
CREATE OR REPLACE FUNCTION auth_session_policy_apply(
  p_session uuid, p_remember boolean, p_fingerprint text, p_ip_key text, p_device_key text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  s public.user_sessions%ROWTYPE;
  remember boolean;
  idle_h int; absolute_h int;
  max_user int := public.ops_limit('session.max_per_user');
  max_device int := public.ops_limit('session.max_per_device');
  action int := public.ops_limit('session.concurrent_action');
  count_remembered boolean := public.ops_limit('session.concurrent_count_remembered') <> 0;
  live_count int; device_count int; excess int; evicted int := 0; n int;
  epoch bigint;
BEGIN
  SELECT * INTO s FROM public.user_sessions WHERE id = p_session AND revoked_at IS NULL FOR UPDATE;
  IF s.id IS NULL OR public.app_ctx_user() IS DISTINCT FROM s.user_id THEN
    RAISE EXCEPTION 'only your own session' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(s.user_id::text, 4007));
  remember := coalesce(p_remember, false)
    AND public.ops_limit('session.remember_enabled') <> 0
    AND (public.ops_limit('session.remember_require_mfa') = 0 OR s.two_factor);
  IF remember THEN
    idle_h := public.ops_limit('session.remember_idle_hours');
    absolute_h := public.ops_limit('session.remember_absolute_hours');
  ELSE
    idle_h := public.ops_limit('session.idle_hours');
    absolute_h := public.ops_limit('session.absolute_hours');
  END IF;
  INSERT INTO public.user_privilege_epochs (user_id) VALUES (s.user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT e.epoch INTO epoch FROM public.user_privilege_epochs e WHERE e.user_id = s.user_id;
  UPDATE public.user_sessions SET
    remember_me = remember,
    idle_hours = idle_h,
    expires_at = created_at + make_interval(hours => absolute_h),
    device_fingerprint_hash = CASE WHEN p_fingerprint ~ '^[0-9a-f]{64}$' THEN p_fingerprint ELSE NULL END,
    device_key = nullif(left(coalesce(p_device_key, ''), 200), ''),
    bound_ip_key = nullif(left(coalesce(p_ip_key, ''), 100), ''),
    binding_mode = (ARRAY['off', 'monitor', 'enforce'])[public.ops_limit('session.binding_mode') + 1],
    binding_ip_mode = public.ops_limit('session.binding_ip_mode'),
    binding_fingerprint_mode = public.ops_limit('session.binding_fingerprint_mode'),
    binding_mismatch_action = public.ops_limit('session.binding_mismatch_action'),
    privilege_epoch = coalesce(epoch, 0),
    policy_applied_at = now()
  WHERE id = p_session
  RETURNING * INTO s;

  IF count_remembered OR NOT remember THEN
    SELECT count(*) INTO live_count FROM public.user_sessions x
     WHERE x.user_id = s.user_id AND x.revoked_at IS NULL AND x.expires_at > now()
       AND x.last_activity_at > now() - make_interval(hours => x.idle_hours)
       AND (count_remembered OR NOT x.remember_me);
    SELECT count(*) INTO device_count FROM public.user_sessions x
     WHERE x.user_id = s.user_id AND x.revoked_at IS NULL AND x.expires_at > now()
       AND x.last_activity_at > now() - make_interval(hours => x.idle_hours)
       AND (count_remembered OR NOT x.remember_me)
       AND s.device_key IS NOT NULL AND x.device_key = s.device_key;
    IF action = 1 AND ((max_user > 0 AND live_count > max_user) OR (max_device > 0 AND device_count > max_device)) THEN
      RAISE EXCEPTION 'session_limit' USING ERRCODE = 'P0001';
    END IF;
    IF action = 2 AND ((max_user > 0 AND live_count > max_user) OR (max_device > 0 AND device_count > max_device)) THEN
      UPDATE public.user_sessions SET revoked_at = now(), revoked_by = s.user_id, revoke_reason = 'concurrent_limit'
       WHERE user_id = s.user_id AND id <> p_session AND revoked_at IS NULL AND (count_remembered OR NOT remember_me);
      GET DIAGNOSTICS evicted = ROW_COUNT;
    ELSE
      IF max_user > 0 AND live_count > max_user THEN
        excess := live_count - max_user;
        UPDATE public.user_sessions SET revoked_at = now(), revoked_by = s.user_id, revoke_reason = 'concurrent_limit'
         WHERE id IN (SELECT x.id FROM public.user_sessions x
                       WHERE x.user_id = s.user_id AND x.id <> p_session AND x.revoked_at IS NULL AND x.expires_at > now()
                         AND x.last_activity_at > now() - make_interval(hours => x.idle_hours)
                         AND (count_remembered OR NOT x.remember_me)
                       ORDER BY x.last_activity_at ASC, x.created_at ASC, x.id ASC LIMIT excess);
        GET DIAGNOSTICS n = ROW_COUNT; evicted := evicted + n;
      END IF;
      IF max_device > 0 AND s.device_key IS NOT NULL THEN
        SELECT count(*) INTO device_count FROM public.user_sessions x
         WHERE x.user_id = s.user_id AND x.revoked_at IS NULL AND x.expires_at > now()
           AND x.last_activity_at > now() - make_interval(hours => x.idle_hours)
           AND (count_remembered OR NOT x.remember_me) AND x.device_key = s.device_key;
        IF device_count > max_device THEN
          excess := device_count - max_device;
          UPDATE public.user_sessions SET revoked_at = now(), revoked_by = s.user_id, revoke_reason = 'concurrent_limit'
           WHERE id IN (SELECT x.id FROM public.user_sessions x
                         WHERE x.user_id = s.user_id AND x.id <> p_session AND x.revoked_at IS NULL AND x.expires_at > now()
                           AND x.last_activity_at > now() - make_interval(hours => x.idle_hours)
                           AND (count_remembered OR NOT x.remember_me) AND x.device_key = s.device_key
                         ORDER BY x.last_activity_at ASC, x.created_at ASC, x.id ASC LIMIT excess);
          GET DIAGNOSTICS n = ROW_COUNT; evicted := evicted + n;
        END IF;
      END IF;
    END IF;
    IF evicted > 0 AND public.ops_limit('session.audit_limit') <> 0 THEN
      PERFORM public.sec_log_write('session_limit_reached', 'info', s.user_id, NULL,
        jsonb_build_object('evicted', evicted, 'max_per_user', max_user, 'max_per_device', max_device, 'action', action),
        jsonb_build_object('session_id', p_session::text));
    END IF;
  END IF;
  RETURN jsonb_build_object('remember_me', remember, 'idle_hours', idle_h, 'absolute_hours', absolute_h,
    'expires_at', s.expires_at, 'binding_mode', s.binding_mode, 'evicted', evicted);
END $$;

-- Deferred so the audit row sees the policy snapshot applied later in the sign-in transaction.
CREATE OR REPLACE FUNCTION sec_log_session_created() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE detail jsonb;
BEGIN
  IF public.ops_limit('session.audit_create') = 0 THEN RETURN NULL; END IF;
  -- The row may have been ended in the same transaction; read its final snapshot.
  SELECT CASE WHEN public.ops_limit('session.audit_detail_level') = 0
      THEN jsonb_build_object('auth_method', x.auth_method::text)
      ELSE jsonb_build_object('auth_method', x.auth_method::text, 'remember_me', x.remember_me,
        'idle_hours', x.idle_hours, 'expires_at', x.expires_at, 'binding_mode', x.binding_mode,
        'ip', host(x.ip), 'device_fingerprint_prefix', left(x.device_fingerprint_hash, 12)) END
    INTO detail FROM public.user_sessions x WHERE x.id = NEW.id;
  PERFORM public.sec_log_write('session_created', 'success', NEW.user_id, NULL, detail,
    jsonb_build_object('session_id', NEW.id::text, 'ip', host(NEW.ip), 'user_agent', NEW.user_agent));
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_sec_log_session_created ON user_sessions;
CREATE CONSTRAINT TRIGGER zz_sec_log_session_created AFTER INSERT ON user_sessions
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION sec_log_session_created();

-- Binding mismatch: the caller proves possession with the token hash. Returns ok | monitor | grace | revoke | step_up.
CREATE OR REPLACE FUNCTION auth_session_binding_check(
  p_session uuid, p_token_hash text, p_fingerprint text, p_ip_key text, p_mismatch_key text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  s public.user_sessions%ROWTYPE;
  apply_existing boolean := public.ops_limit('session.policy_apply_existing') <> 0;
  mode text; action int; grace int;
  audit_now boolean;
BEGIN
  SELECT * INTO s FROM public.user_sessions
   WHERE id = p_session AND token_hash = p_token_hash AND revoked_at IS NULL FOR UPDATE;
  IF s.id IS NULL THEN RETURN 'revoke'; END IF;
  mode := CASE WHEN apply_existing THEN (ARRAY['off', 'monitor', 'enforce'])[public.ops_limit('session.binding_mode') + 1] ELSE s.binding_mode END;
  action := CASE WHEN apply_existing THEN public.ops_limit('session.binding_mismatch_action') ELSE s.binding_mismatch_action END;
  grace := public.ops_limit('session.binding_grace_minutes');
  audit_now := public.ops_limit('session.audit_binding') <> 0
    AND (s.binding_last_mismatch_key IS DISTINCT FROM p_mismatch_key
         OR s.binding_last_audit_at IS NULL OR s.binding_last_audit_at < now() - interval '1 hour');
  IF mode = 'off' THEN RETURN 'ok'; END IF;
  IF audit_now THEN
    PERFORM public.sec_log_write('session_binding_mismatch',
      CASE WHEN mode = 'enforce' AND action <> 2 THEN 'failure' ELSE 'info' END,
      s.user_id, NULL,
      jsonb_build_object('mode', mode, 'action', action, 'bound_ip_key', s.bound_ip_key, 'seen_ip_key', p_ip_key,
        'fingerprint_changed', s.device_fingerprint_hash IS DISTINCT FROM p_fingerprint),
      jsonb_build_object('session_id', s.id::text));
  END IF;
  UPDATE public.user_sessions SET binding_last_mismatch_key = left(p_mismatch_key, 200),
    binding_last_audit_at = CASE WHEN audit_now THEN now() ELSE binding_last_audit_at END,
    binding_challenged_at = CASE WHEN mode = 'enforce' AND action <> 2 THEN coalesce(binding_challenged_at, now()) ELSE binding_challenged_at END
   WHERE id = s.id RETURNING * INTO s;
  IF mode = 'monitor' OR action = 2 THEN RETURN 'monitor'; END IF;
  IF grace > 0 AND s.binding_challenged_at > now() - make_interval(mins => grace) THEN RETURN 'grace'; END IF;
  IF action = 1 THEN RETURN 'step_up'; END IF;
  UPDATE public.user_sessions SET revoked_at = now(), revoked_by = s.user_id, revoke_reason = 'binding_mismatch'
   WHERE id = s.id AND revoked_at IS NULL;
  RETURN 'revoke';
END $$;

-- After a successful step-up, optionally rebind to the device/address that proved the password (+ code).
CREATE OR REPLACE FUNCTION auth_session_rebind(p_session uuid, p_fingerprint text, p_ip_key text, p_device_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.user_sessions%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.user_sessions WHERE id = p_session AND revoked_at IS NULL FOR UPDATE;
  IF s.id IS NULL OR public.app_ctx_user() IS DISTINCT FROM s.user_id THEN
    RAISE EXCEPTION 'only your own session' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.ops_limit('session.binding_update_on_stepup') = 0 AND s.binding_challenged_at IS NULL THEN RETURN; END IF;
  UPDATE public.user_sessions SET
    device_fingerprint_hash = CASE WHEN p_fingerprint ~ '^[0-9a-f]{64}$' THEN p_fingerprint ELSE device_fingerprint_hash END,
    device_key = coalesce(nullif(left(coalesce(p_device_key, ''), 200), ''), device_key),
    bound_ip_key = coalesce(nullif(left(coalesce(p_ip_key, ''), 100), ''), bound_ip_key),
    binding_mode = (ARRAY['off', 'monitor', 'enforce'])[public.ops_limit('session.binding_mode') + 1],
    binding_ip_mode = public.ops_limit('session.binding_ip_mode'),
    binding_fingerprint_mode = public.ops_limit('session.binding_fingerprint_mode'),
    binding_mismatch_action = public.ops_limit('session.binding_mismatch_action'),
    binding_challenged_at = NULL, binding_last_mismatch_key = NULL
   WHERE id = s.id;
  IF public.ops_limit('session.audit_binding') <> 0 THEN
    PERFORM public.sec_log_write('session_binding_mismatch', 'info', s.user_id, NULL,
      jsonb_build_object('rebound_after_stepup', true), jsonb_build_object('session_id', s.id::text));
  END IF;
END $$;

-- Privilege withdrawal: bump each affected user's epoch and revoke sessions per policy, whoever the writer is.
CREATE OR REPLACE FUNCTION session_privilege_users_for_profile(p_profile uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::uuid[]) FROM (
    SELECT a.user_id AS u FROM public.user_role_assignment_profiles ap
      JOIN public.user_role_assignments a ON a.id = ap.assignment_id WHERE ap.profile_id = p_profile
    UNION
    SELECT a.user_id FROM public.roles r JOIN public.user_role_assignments a ON a.role_id = r.id
     WHERE r.default_profile_id = p_profile
  ) x
$$;
CREATE OR REPLACE FUNCTION session_privilege_users_for_role(p_role uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT user_id), ARRAY[]::uuid[]) FROM public.user_role_assignments WHERE role_id = p_role
$$;
CREATE OR REPLACE FUNCTION session_privilege_users_for_delegation(p_delegation uuid) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT u), ARRAY[]::uuid[]) FROM (
    SELECT d.target_user_id AS u FROM public.delegations d WHERE d.id = p_delegation AND d.target_user_id IS NOT NULL
    UNION
    SELECT a.user_id FROM public.delegations d JOIN public.user_role_assignments a ON a.role_id = d.target_role_id WHERE d.id = p_delegation
    UNION
    SELECT gm.user_id FROM public.delegations d JOIN public.group_members gm ON gm.group_id = d.target_group_id WHERE d.id = p_delegation
  ) x WHERE u IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION session_privilege_apply(p_users uuid[], p_source text, p_is_grant boolean DEFAULT false) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  mode int := public.ops_limit('session.privilege_revoke_mode');
  clear_stepup boolean := public.ops_limit('session.privilege_clear_stepup') <> 0;
  actor uuid := public.app_ctx_user();
  current_session uuid := public.log_ctx_uuid('session_id');
  u uuid; new_epoch bigint; revoked int; total int := 0;
BEGIN
  IF p_users IS NULL OR cardinality(p_users) = 0 THEN RETURN 0; END IF;
  IF coalesce(p_is_grant, false) AND public.ops_limit('session.privilege_include_grants') = 0 THEN RETURN 0; END IF;
  FOR u IN SELECT DISTINCT x FROM unnest(p_users) x WHERE x IS NOT NULL LOOP
    INSERT INTO public.user_privilege_epochs (user_id, epoch, last_source) VALUES (u, 1, left(p_source, 200))
      ON CONFLICT (user_id) DO UPDATE SET epoch = public.user_privilege_epochs.epoch + 1,
        updated_at = now(), last_source = left(p_source, 200)
      RETURNING epoch INTO new_epoch;
    revoked := 0;
    IF mode = 2 OR (mode = 1 AND actor IS DISTINCT FROM u) THEN
      UPDATE public.user_sessions SET revoked_at = now(), revoked_by = actor, revoke_reason = 'privilege_revoked'
       WHERE user_id = u AND revoked_at IS NULL;
      GET DIAGNOSTICS revoked = ROW_COUNT;
    ELSIF mode = 1 THEN
      UPDATE public.user_sessions SET revoked_at = now(), revoked_by = actor, revoke_reason = 'privilege_revoked'
       WHERE user_id = u AND revoked_at IS NULL AND id IS DISTINCT FROM current_session;
      GET DIAGNOSTICS revoked = ROW_COUNT;
    END IF;
    UPDATE public.user_sessions SET privilege_epoch = new_epoch,
      stepup_at = CASE WHEN clear_stepup THEN NULL ELSE stepup_at END
     WHERE user_id = u AND revoked_at IS NULL;
    total := total + revoked;
    IF public.ops_limit('session.audit_privilege') <> 0 THEN
      PERFORM public.sec_log_write('privilege_sessions_revoked', 'info', u, NULL,
        jsonb_build_object('source', left(p_source, 200), 'mode', mode, 'revoked', revoked, 'epoch', new_epoch, 'grant', coalesce(p_is_grant, false)),
        jsonb_build_object('session_id', CASE WHEN actor = u THEN current_session::text ELSE NULL END));
    END IF;
  END LOOP;
  RETURN total;
END $$;

CREATE OR REPLACE FUNCTION session_privilege_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  o jsonb := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) ELSE NULL END;
  n jsonb := CASE WHEN TG_OP IN ('INSERT', 'UPDATE') THEN to_jsonb(NEW) ELSE NULL END;
  users uuid[] := ARRAY[]::uuid[];
  is_grant boolean := TG_OP = 'INSERT';
  relevant boolean := true;
BEGIN
  IF TG_TABLE_NAME = 'user_role_assignments' THEN
    users := ARRAY[(o ->> 'user_id')::uuid, (n ->> 'user_id')::uuid];
    IF TG_OP = 'UPDATE' AND NOT (
      o ->> 'role_id' IS DISTINCT FROM n ->> 'role_id' OR o ->> 'permission_level' IS DISTINCT FROM n ->> 'permission_level'
      OR o ->> 'valid_from' IS DISTINCT FROM n ->> 'valid_from' OR o ->> 'valid_to' IS DISTINCT FROM n ->> 'valid_to'
      OR o ->> 'all_regions' IS DISTINCT FROM n ->> 'all_regions' OR o ->> 'all_modules' IS DISTINCT FROM n ->> 'all_modules'
      OR o ->> 'team' IS DISTINCT FROM n ->> 'team') THEN relevant := false; END IF;
  ELSIF TG_TABLE_NAME IN ('user_role_assignment_regions', 'user_role_assignment_modules', 'user_role_assignment_profiles') THEN
    SELECT coalesce(array_agg(a.user_id), ARRAY[]::uuid[]) INTO users FROM public.user_role_assignments a
     WHERE a.id IN ((o ->> 'assignment_id')::uuid, (n ->> 'assignment_id')::uuid);
  ELSIF TG_TABLE_NAME = 'group_members' THEN
    users := ARRAY[(o ->> 'user_id')::uuid, (n ->> 'user_id')::uuid];
  ELSIF TG_TABLE_NAME = 'groups' THEN
    relevant := TG_OP = 'UPDATE' AND ((o ->> 'is_active')::boolean AND NOT (n ->> 'is_active')::boolean
      OR (o ->> 'is_system_admins')::boolean AND NOT (n ->> 'is_system_admins')::boolean);
    IF relevant THEN SELECT coalesce(array_agg(user_id), ARRAY[]::uuid[]) INTO users FROM public.group_members WHERE group_id = (o ->> 'id')::uuid; END IF;
  ELSIF TG_TABLE_NAME = 'permission_grants' THEN
    users := public.session_privilege_users_for_profile(coalesce((o ->> 'profile_id')::uuid, (n ->> 'profile_id')::uuid));
  ELSIF TG_TABLE_NAME = 'field_permissions' THEN
    users := public.session_privilege_users_for_role(coalesce((o ->> 'role_id')::uuid, (n ->> 'role_id')::uuid))
          || public.session_privilege_users_for_profile(coalesce((o ->> 'profile_id')::uuid, (n ->> 'profile_id')::uuid));
    IF TG_OP = 'UPDATE' AND o ->> 'access' IS NOT DISTINCT FROM n ->> 'access'
       AND o ->> 'role_id' IS NOT DISTINCT FROM n ->> 'role_id' AND o ->> 'profile_id' IS NOT DISTINCT FROM n ->> 'profile_id'
    THEN relevant := false; END IF;
  ELSIF TG_TABLE_NAME = 'roles' THEN
    relevant := TG_OP = 'UPDATE' AND (((o ->> 'is_active')::boolean AND NOT (n ->> 'is_active')::boolean)
      OR o ->> 'default_profile_id' IS DISTINCT FROM n ->> 'default_profile_id');
    IF relevant THEN users := public.session_privilege_users_for_role((o ->> 'id')::uuid); END IF;
  ELSIF TG_TABLE_NAME = 'permission_profiles' THEN
    relevant := TG_OP = 'UPDATE' AND (o ->> 'is_active')::boolean AND NOT (n ->> 'is_active')::boolean;
    IF relevant THEN users := public.session_privilege_users_for_profile((o ->> 'id')::uuid); END IF;
  ELSIF TG_TABLE_NAME = 'delegations' THEN
    IF TG_OP = 'UPDATE' THEN
      relevant := (NOT coalesce((o ->> 'revoked')::boolean, false) AND coalesce((n ->> 'revoked')::boolean, false))
        OR (o ->> 'valid_to' IS DISTINCT FROM n ->> 'valid_to' AND (n ->> 'valid_to') IS NOT NULL
            AND ((o ->> 'valid_to') IS NULL OR (n ->> 'valid_to')::timestamptz < (o ->> 'valid_to')::timestamptz))
        OR ((o ->> 'is_full')::boolean AND NOT (n ->> 'is_full')::boolean)
        OR ((o ->> 'all_regions')::boolean AND NOT (n ->> 'all_regions')::boolean)
        OR o ->> 'target_user_id' IS DISTINCT FROM n ->> 'target_user_id'
        OR o ->> 'target_role_id' IS DISTINCT FROM n ->> 'target_role_id'
        OR o ->> 'target_group_id' IS DISTINCT FROM n ->> 'target_group_id';
    END IF;
    IF relevant THEN users := public.session_privilege_users_for_delegation(coalesce((o ->> 'id')::uuid, (n ->> 'id')::uuid)); END IF;
  ELSIF TG_TABLE_NAME IN ('delegation_grants', 'delegation_regions') THEN
    users := public.session_privilege_users_for_delegation(coalesce((o ->> 'delegation_id')::uuid, (n ->> 'delegation_id')::uuid));
  END IF;
  IF relevant THEN
    PERFORM public.session_privilege_apply(users, TG_TABLE_NAME || ':' || lower(TG_OP), is_grant);
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'user_role_assignments', 'user_role_assignment_regions', 'user_role_assignment_modules',
    'user_role_assignment_profiles', 'group_members', 'groups', 'permission_grants', 'field_permissions',
    'roles', 'permission_profiles', 'delegations', 'delegation_grants', 'delegation_regions'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zz_session_privilege_change ON public.%I', t);
    EXECUTE format('CREATE TRIGGER zz_session_privilege_change AFTER INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.session_privilege_change()', t);
  END LOOP;
END $$;

-- Ownership and execute rights: identity doors only; the app role gets EXECUTE, never table rights.
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'auth_pending_set_remember(text,uuid,boolean)', 'auth_pending_remember(text)',
    'auth_device_challenge_set_remember(text,uuid,boolean)', 'auth_device_challenge_remember(text)',
    'auth_session_policy_apply(uuid,boolean,text,text,text)',
    'auth_session_binding_check(uuid,text,text,text,text)',
    'auth_session_rebind(uuid,text,text,text)',
    'session_privilege_users_for_profile(uuid)', 'session_privilege_users_for_role(uuid)',
    'session_privilege_users_for_delegation(uuid)', 'session_privilege_apply(uuid[],text,boolean)',
    'sec_log_session_created()', 'session_privilege_change()', 'session_policy_validate_settings()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_identity_owner', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['pmis_app', 'sham_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.auth_pending_set_remember(text,uuid,boolean), public.auth_pending_remember(text), public.auth_device_challenge_set_remember(text,uuid,boolean), public.auth_device_challenge_remember(text), public.auth_session_policy_apply(uuid,boolean,text,text,text), public.auth_session_binding_check(uuid,text,text,text,text), public.auth_session_rebind(uuid,text,text,text) TO %I', r);
      EXECUTE format('REVOKE ALL ON public.user_privilege_epochs FROM %I', r);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('session_cookie_policy_applied', 'setting', 'ops.limits',
  jsonb_build_object('item', 'SEC27-20261221-03', 'cookie', '__Host-sham_session', 'remember_me', true,
    'concurrent_limits', true, 'binding', true, 'privilege_revocation', true, 'audit', true),
  'SEC27-20261221-03: complete session cookie and Secure policy (migration 4007).');

-- Effective idle deadline: snapshot, or current policy for existing sessions when that setting is on.
CREATE OR REPLACE FUNCTION session_effective_idle_hours(p_remember boolean, p_snapshot integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN public.ops_limit('session.policy_apply_existing') <> 0
    THEN CASE WHEN coalesce(p_remember, false) THEN public.ops_limit('session.remember_idle_hours')
              ELSE public.ops_limit('session.idle_hours') END
    ELSE coalesce(p_snapshot, public.ops_limit('session.idle_hours')) END
$$;
DO $$
DECLARE f text; d text; n text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.auth_self_session_ok(uuid,uuid,boolean)', 'public.sec_log_session_expired(uuid)'] LOOP
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'public.ops_limit(''session.idle_hours'')',
      'public.session_effective_idle_hours(s.remember_me, s.idle_hours)');
    n := replace(n, 'interval ''8 hours''',
      'make_interval(hours => public.session_effective_idle_hours(s.remember_me, s.idle_hours))');
    IF n <> d THEN EXECUTE n;
    ELSIF position('session_effective_idle_hours' IN d) = 0 THEN
      RAISE EXCEPTION 'idle anchor not found in %', f;
    END IF;
  END LOOP;
  ALTER FUNCTION public.session_effective_idle_hours(boolean,integer) OWNER TO pmis_identity_owner;
  REVOKE ALL ON FUNCTION public.session_effective_idle_hours(boolean,integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.session_effective_idle_hours(boolean,integer) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.session_effective_idle_hours(boolean,integer) TO sham_app;
  END IF;
END $$;
