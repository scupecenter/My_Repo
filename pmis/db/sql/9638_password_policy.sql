-- 9638: password policy (settings-completeness audit P16, gap #14; SEC27-20261221-02, Master Items9665): the password
-- rules stop being hardcoded and the full policy is enforced server-side from the screen.
--
-- 1. SETTING. `password.policy` = {"version": 0, "min_length": 12, "max_length": 128, "require_uppercase": false,
--    "require_lowercase": false, "require_digit": false, "require_symbol": false, "expiry_days": null,
--    "history_count": 5, "block_common": true, "block_sequential": true, "breached_mode": "fail_open",
--    "breached_endpoint": "https://api.pwnedpasswords.com/range/", "block_personal": true,
--    "force_change_first_login": true, "force_change_admin_reset": true, "min_strength_score": 0}.
--    Length/complexity/expiry defaults are exactly the behaviour before the setting existed; common, breached
--    (k-anonymity range check, only 5 hex chars of the SHA-1 leave the server) and personal-data blocking, the
--    last-5 history and forced change are the secure defaults. expiry_days null = a password never expires.
-- 2. READERS. password_policy_json() reads the setting (System Admin screen); password_policy_public() reads only what a
--    password form shows (no endpoint, no forced-change switches, no version, no audit data).
--    password_expiry_status(user) reports whether that user's password is expired and when it expires, counted from
--    local_credentials.set_at; no row, no expiry set, or an active expiry exemption is never expired.
-- 3. WRITER. admin_save_password_policy(config, reason, version): System Admin, reason, step-up and If-Match, validated
--    (min 8..64, max 16..256, max longer than min, expiry 1..3650 or null, history 0..12, breached mode, https
--    endpoint, strength floor 0..4), audited (password_policy_update, before/after).
-- 4. HISTORY. local_password_history records every password hash ever set, by trigger on local_credentials, so no
--    path (change, email reset, admin create/reset, invitation, installer) can skip it; the current hash of every
--    existing credential is backfilled. password_history_hashes(user, n) returns the last n hashes for the API's
--    reuse check. Only the last 24 rows per user are kept.
-- 5. FORCED CHANGE. A BEFORE trigger on local_credentials applies force_change_first_login (insert with
--    must_change) and force_change_admin_reset (update with must_change) from the same setting, so no caller can
--    skip or invent a forced change.
-- 6. EXCEPTIONS. password_policy_exemptions: one active documented exception per user (scopes complexity,
--    common_breached, personal, history, expiry, strength — length is never exempt), granted/revoked by a System
--    Admin with reason and step-up, optional expiry, audited (password_policy_exemption_grant/revoke).
-- 7. WHERE IT APPLIES. The API validates every new password through PasswordPolicyService.validateNewPassword
--    (invitation registration, POST /auth/local/password, POST /auth/local/password-reset/confirm, admin create
--    and admin reset, temporary-password generation). An expired password makes must_change_password true at
--    sign-in (UserStateService). Passwords set before a change keep working until they are changed or expire.
-- Mirror: db/sql/9638_password_policy.sql (kept byte-identical).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('password.policy', '{"version": 0, "min_length": 12, "max_length": 128, "require_uppercase": false, "require_lowercase": false, "require_digit": false, "require_symbol": false, "expiry_days": null, "history_count": 5, "block_common": true, "block_sequential": true, "breached_mode": "fail_open", "breached_endpoint": "https://api.pwnedpasswords.com/range/", "block_personal": true, "force_change_first_login": true, "force_change_admin_reset": true, "min_strength_score": 0}'::jsonb,
        'Password policy: length, complexity, expiry, history, common/breached/personal blocking, forced change, strength floor. See migration 9638.', now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value || settings.value;

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables: history and documented exceptions (definer functions only; no app role reads them directly)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.local_password_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  password_hash text NOT NULL,
  set_at timestamptz NOT NULL DEFAULT now(),
  set_by uuid REFERENCES public.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS local_password_history_user_idx ON public.local_password_history (user_id, set_at DESC);

CREATE TABLE IF NOT EXISTS public.password_policy_exemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scopes text[] NOT NULL CHECK (cardinality(scopes) BETWEEN 1 AND 6
    AND scopes <@ ARRAY['complexity', 'common_breached', 'personal', 'history', 'expiry', 'strength']::text[]),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  granted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  revoke_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS password_policy_exemptions_active_idx
  ON public.password_policy_exemptions (user_id) WHERE revoked_at IS NULL;

ALTER TABLE public.local_password_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.password_policy_exemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.local_password_history, public.password_policy_exemptions FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.local_password_history, public.password_policy_exemptions FROM pmis_app;
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.local_password_history, public.password_policy_exemptions TO pmis_definer;

-- Backfill: the current password of every existing credential counts as the newest history entry.
INSERT INTO public.local_password_history (user_id, password_hash, set_at, set_by)
SELECT lc.user_id, lc.password_hash, lc.set_at, lc.set_by FROM public.local_credentials lc
WHERE NOT EXISTS (SELECT 1 FROM public.local_password_history h WHERE h.user_id = lc.user_id AND h.password_hash = lc.password_hash);

-- ---------------------------------------------------------------------------------------------------------------------
-- Readers
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION password_policy_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'min_length', coalesce((s.value ->> 'min_length')::int, 12),
    'max_length', coalesce((s.value ->> 'max_length')::int, 128),
    'require_uppercase', coalesce((s.value ->> 'require_uppercase')::boolean, false),
    'require_lowercase', coalesce((s.value ->> 'require_lowercase')::boolean, false),
    'require_digit', coalesce((s.value ->> 'require_digit')::boolean, false),
    'require_symbol', coalesce((s.value ->> 'require_symbol')::boolean, false),
    'expiry_days', (s.value ->> 'expiry_days')::int,
    'history_count', coalesce((s.value ->> 'history_count')::int, 5),
    'block_common', coalesce((s.value ->> 'block_common')::boolean, true),
    'block_sequential', coalesce((s.value ->> 'block_sequential')::boolean, true),
    'breached_mode', coalesce(s.value ->> 'breached_mode', 'fail_open'),
    'breached_endpoint', coalesce(s.value ->> 'breached_endpoint', 'https://api.pwnedpasswords.com/range/'),
    'block_personal', coalesce((s.value ->> 'block_personal')::boolean, true),
    'force_change_first_login', coalesce((s.value ->> 'force_change_first_login')::boolean, true),
    'force_change_admin_reset', coalesce((s.value ->> 'force_change_admin_reset')::boolean, true),
    'min_strength_score', coalesce((s.value ->> 'min_strength_score')::int, 0),
    'version', coalesce((s.value ->> 'version')::int, 0), 'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM public.settings s WHERE s.key = 'password.policy'
$$;

CREATE OR REPLACE FUNCTION password_policy_public() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'min_length', coalesce((s.value ->> 'min_length')::int, 12),
    'max_length', coalesce((s.value ->> 'max_length')::int, 128),
    'require_uppercase', coalesce((s.value ->> 'require_uppercase')::boolean, false),
    'require_lowercase', coalesce((s.value ->> 'require_lowercase')::boolean, false),
    'require_digit', coalesce((s.value ->> 'require_digit')::boolean, false),
    'require_symbol', coalesce((s.value ->> 'require_symbol')::boolean, false),
    'expiry_days', (s.value ->> 'expiry_days')::int,
    'history_count', coalesce((s.value ->> 'history_count')::int, 5),
    'block_common', coalesce((s.value ->> 'block_common')::boolean, true),
    'block_sequential', coalesce((s.value ->> 'block_sequential')::boolean, true),
    'breached_mode', coalesce(s.value ->> 'breached_mode', 'fail_open'),
    'block_personal', coalesce((s.value ->> 'block_personal')::boolean, true),
    'min_strength_score', coalesce((s.value ->> 'min_strength_score')::int, 0))
  FROM public.settings s WHERE s.key = 'password.policy'
$$;

CREATE OR REPLACE FUNCTION password_policy_exemption_scopes(p_user_id uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT e.scopes FROM public.password_policy_exemptions e
    WHERE e.user_id = p_user_id AND e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())
    ORDER BY e.granted_at DESC LIMIT 1), ARRAY[]::text[])
$$;

CREATE OR REPLACE FUNCTION password_expiry_status(p_user_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d int;
  set_at timestamptz;
  exp timestamptz;
BEGIN
  SELECT (value ->> 'expiry_days')::int INTO d FROM public.settings WHERE key = 'password.policy';
  SELECT lc.set_at INTO set_at FROM public.local_credentials lc WHERE lc.user_id = p_user_id;
  IF d IS NULL OR set_at IS NULL OR 'expiry' = ANY (public.password_policy_exemption_scopes(p_user_id)) THEN
    RETURN jsonb_build_object('expired', false, 'expires_at', NULL, 'days_left', NULL);
  END IF;
  exp := set_at + make_interval(days => d);
  RETURN jsonb_build_object('expired', exp < now(), 'expires_at', exp,
    'days_left', greatest(0, floor(extract(epoch FROM (exp - now())) / 86400))::int);
END $$;

CREATE OR REPLACE FUNCTION password_history_hashes(p_user_id uuid, p_count integer) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(h.password_hash ORDER BY h.set_at DESC, h.id DESC), ARRAY[]::text[])
  FROM (SELECT password_hash, set_at, id FROM public.local_password_history
        WHERE user_id = p_user_id ORDER BY set_at DESC, id DESC
        LIMIT greatest(0, least(coalesce(p_count, 0), 12))) h
$$;

CREATE OR REPLACE FUNCTION password_policy_exemptions_list() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'user', jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', nullif(btrim(u.employee_id), '')),
    'scopes', to_jsonb(e.scopes), 'reason', e.reason,
    'granted_by', CASE WHEN g.id IS NULL THEN NULL ELSE jsonb_build_object('id', g.id, 'display_name', g.display_name) END,
    'granted_at', e.granted_at, 'expires_at', e.expires_at) ORDER BY e.granted_at DESC), '[]'::jsonb)
  FROM public.password_policy_exemptions e
  JOIN public.users u ON u.id = e.user_id
  LEFT JOIN public.users g ON g.id = e.granted_by
  WHERE e.revoked_at IS NULL AND (e.expires_at IS NULL OR e.expires_at > now())
$$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Triggers on local_credentials: history recording and forced-change switches
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION password_history_record() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.local_password_history (user_id, password_hash, set_at, set_by)
  VALUES (NEW.user_id, NEW.password_hash, coalesce(NEW.set_at, now()), NEW.set_by);
  DELETE FROM public.local_password_history h WHERE h.user_id = NEW.user_id AND h.id IN (
    SELECT id FROM public.local_password_history WHERE user_id = NEW.user_id
    ORDER BY set_at DESC, id DESC OFFSET 24);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION password_force_change_apply() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  IF NEW.must_change THEN
    SELECT value INTO v FROM public.settings WHERE key = 'password.policy';
    IF TG_OP = 'INSERT' AND coalesce((v ->> 'force_change_first_login')::boolean, true) = false THEN
      NEW.must_change := false;
    ELSIF TG_OP = 'UPDATE' AND coalesce((v ->> 'force_change_admin_reset')::boolean, true) = false THEN
      NEW.must_change := false;
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS local_credentials_password_history ON public.local_credentials;
CREATE TRIGGER local_credentials_password_history
  AFTER INSERT OR UPDATE OF password_hash ON public.local_credentials
  FOR EACH ROW EXECUTE FUNCTION public.password_history_record();

DROP TRIGGER IF EXISTS local_credentials_force_change ON public.local_credentials;
CREATE TRIGGER local_credentials_force_change
  BEFORE INSERT OR UPDATE OF password_hash, must_change ON public.local_credentials
  FOR EACH ROW EXECUTE FUNCTION public.password_force_change_apply();

-- ---------------------------------------------------------------------------------------------------------------------
-- Writers: the policy itself and the documented exceptions (System Admin, reason, step-up, audited)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_save_password_policy(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur jsonb; v int; errs jsonb := '[]'::jsonb; before jsonb; after jsonb; kk text;
  min_len int; max_len int; exp_days int; hist int; strength int;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'password policy: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'password.policy' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'password.policy';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('min_length', 'max_length', 'require_uppercase', 'require_lowercase', 'require_digit', 'require_symbol',
                  'expiry_days', 'history_count', 'block_common', 'block_sequential', 'breached_mode', 'breached_endpoint', 'block_personal',
                  'force_change_first_login', 'force_change_admin_reset', 'min_strength_score') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'min_length') IS DISTINCT FROM 'number' OR (p_config ->> 'min_length') !~ '^[0-9]+$'
     OR (p_config ->> 'min_length')::int < 8 OR (p_config ->> 'min_length')::int > 64 THEN
    errs := errs || public.reg_err_item('/min_length', 'out_of_range', 'A whole number from 8 to 64.');
  ELSE min_len := (p_config ->> 'min_length')::int;
  END IF;
  IF jsonb_typeof(p_config -> 'max_length') IS DISTINCT FROM 'number' OR (p_config ->> 'max_length') !~ '^[0-9]+$'
     OR (p_config ->> 'max_length')::int < 16 OR (p_config ->> 'max_length')::int > 256 THEN
    errs := errs || public.reg_err_item('/max_length', 'out_of_range', 'A whole number from 16 to 256.');
  ELSE max_len := (p_config ->> 'max_length')::int;
  END IF;
  IF min_len IS NOT NULL AND max_len IS NOT NULL AND max_len <= min_len THEN
    errs := errs || public.reg_err_item('/max_length', 'invalid', 'Longer than the minimum length.');
  END IF;
  FOR kk IN SELECT unnest(ARRAY['require_uppercase', 'require_lowercase', 'require_digit', 'require_symbol',
                                'block_common', 'block_sequential', 'block_personal', 'force_change_first_login', 'force_change_admin_reset']) LOOP
    IF jsonb_typeof(p_config -> kk) IS DISTINCT FROM 'boolean' THEN
      errs := errs || public.reg_err_item('/' || kk, 'required', 'true or false.');
    END IF;
  END LOOP;
  IF p_config -> 'expiry_days' IS NOT NULL AND p_config -> 'expiry_days' <> 'null'::jsonb THEN
    IF jsonb_typeof(p_config -> 'expiry_days') IS DISTINCT FROM 'number' OR (p_config ->> 'expiry_days') !~ '^[0-9]+$'
       OR (p_config ->> 'expiry_days')::int < 1 OR (p_config ->> 'expiry_days')::int > 3650 THEN
      errs := errs || public.reg_err_item('/expiry_days', 'out_of_range', 'A whole number of days from 1 to 3650, or empty for never.');
    ELSE exp_days := (p_config ->> 'expiry_days')::int;
    END IF;
  END IF;
  IF jsonb_typeof(p_config -> 'history_count') IS DISTINCT FROM 'number' OR (p_config ->> 'history_count') !~ '^[0-9]+$'
     OR (p_config ->> 'history_count')::int > 12 THEN
    errs := errs || public.reg_err_item('/history_count', 'out_of_range', 'A whole number from 0 to 12.');
  ELSE hist := (p_config ->> 'history_count')::int;
  END IF;
  IF coalesce(p_config ->> 'breached_mode', '') NOT IN ('off', 'fail_open', 'fail_closed') THEN
    errs := errs || public.reg_err_item('/breached_mode', 'invalid', 'off, fail_open or fail_closed.');
  END IF;
  IF coalesce(p_config ->> 'breached_endpoint', '') !~ '^https://[^[:space:]]{4,255}$' THEN
    errs := errs || public.reg_err_item('/breached_endpoint', 'invalid', 'An https address.');
  END IF;
  IF jsonb_typeof(p_config -> 'min_strength_score') IS DISTINCT FROM 'number' OR (p_config ->> 'min_strength_score') !~ '^[0-9]+$'
     OR (p_config ->> 'min_strength_score')::int > 4 THEN
    errs := errs || public.reg_err_item('/min_strength_score', 'out_of_range', 'A whole number from 0 to 4.');
  ELSE strength := (p_config ->> 'min_strength_score')::int;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.password_policy_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('password.policy', jsonb_build_object('version', v + 1, 'min_length', min_len, 'max_length', max_len,
          'require_uppercase', p_config -> 'require_uppercase', 'require_lowercase', p_config -> 'require_lowercase',
          'require_digit', p_config -> 'require_digit', 'require_symbol', p_config -> 'require_symbol',
          'expiry_days', CASE WHEN exp_days IS NULL THEN 'null'::jsonb ELSE to_jsonb(exp_days) END,
          'history_count', hist, 'block_common', p_config -> 'block_common', 'block_sequential', p_config -> 'block_sequential',
          'breached_mode', p_config -> 'breached_mode', 'breached_endpoint', p_config -> 'breached_endpoint',
          'block_personal', p_config -> 'block_personal',
          'force_change_first_login', p_config -> 'force_change_first_login',
          'force_change_admin_reset', p_config -> 'force_change_admin_reset',
          'min_strength_score', strength),
          'Password policy: length, complexity, expiry, history, common/breached/personal blocking, forced change, strength floor. See migration 9638.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.password_policy_json();
  PERFORM public.log_audit_write('password_policy_update', 'setting', 'password.policy', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION admin_grant_password_policy_exemption(p_user_id uuid, p_scopes text[], p_reason text, p_expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'password policy exemption: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND deleted_at IS NULL) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_scopes IS NULL OR cardinality(p_scopes) < 1
     OR NOT (p_scopes <@ ARRAY['complexity', 'common_breached', 'personal', 'history', 'expiry', 'strength']::text[]) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scopes', 'invalid', 'One or more exemption scopes.')));
  END IF;
  IF p_expires_at IS NOT NULL AND p_expires_at <= now() THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/expires_at', 'invalid', 'The expiry must be in the future.')));
  END IF;
  SELECT to_jsonb(e) INTO before FROM public.password_policy_exemptions e WHERE e.user_id = p_user_id AND e.revoked_at IS NULL;
  UPDATE public.password_policy_exemptions
     SET revoked_at = now(), revoked_by = public.app_actor(), revoke_reason = 'Replaced by a new exemption: ' || btrim(p_reason)
   WHERE user_id = p_user_id AND revoked_at IS NULL;
  INSERT INTO public.password_policy_exemptions (user_id, scopes, reason, granted_by, expires_at)
  VALUES (p_user_id, p_scopes, btrim(p_reason), public.app_actor(), p_expires_at)
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('password_policy_exemption_grant', 'user', p_user_id::text, before,
    jsonb_build_object('scopes', to_jsonb(p_scopes), 'expires_at', p_expires_at), btrim(p_reason));
  RETURN nid;
END $$;

CREATE OR REPLACE FUNCTION admin_revoke_password_policy_exemption(p_user_id uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'password policy exemption: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  SELECT to_jsonb(e) INTO before FROM public.password_policy_exemptions e WHERE e.user_id = p_user_id AND e.revoked_at IS NULL;
  IF before IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.password_policy_exemptions
     SET revoked_at = now(), revoked_by = public.app_actor(), revoke_reason = btrim(p_reason)
   WHERE user_id = p_user_id AND revoked_at IS NULL;
  PERFORM public.log_audit_write('password_policy_exemption_revoke', 'user', p_user_id::text, before, NULL, btrim(p_reason));
  RETURN true;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['password_policy_json()', 'password_policy_public()',
                           'admin_save_password_policy(jsonb,text,integer)', 'password_expiry_status(uuid)',
                           'password_policy_exemption_scopes(uuid)', 'password_history_hashes(uuid,integer)',
                           'password_policy_exemptions_list()',
                           'admin_grant_password_policy_exemption(uuid,text[],text,timestamptz)',
                           'admin_revoke_password_policy_exemption(uuid,text)',
                           'password_history_record()', 'password_force_change_apply()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION password_policy_json(), password_policy_public(),
      admin_save_password_policy(jsonb, text, integer), password_expiry_status(uuid),
      password_policy_exemption_scopes(uuid), password_history_hashes(uuid, integer),
      password_policy_exemptions_list(),
      admin_grant_password_policy_exemption(uuid, text[], text, timestamptz),
      admin_revoke_password_policy_exemption(uuid, text) TO pmis_app;
  END IF;
END $$;
