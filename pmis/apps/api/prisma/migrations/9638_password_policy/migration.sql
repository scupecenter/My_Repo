-- 9638: password policy (settings-completeness audit P16, gap #14): the password rules stop being hardcoded.
--
-- 1. SETTING. `password.policy` = {"version": 0, "min_length": 12, "max_length": 128, "require_uppercase": false,
--    "require_lowercase": false, "require_digit": false, "require_symbol": false, "expiry_days": null}.
--    The defaults are exactly today's behaviour (password.policy.ts: PASSWORD_MIN = 12, PASSWORD_MAX = 128, no complexity
--    requirement, no expiry), so nothing changes until an admin saves a value. expiry_days null = a password never expires.
-- 2. READERS. password_policy_json() reads the setting (System Admin screen); password_policy_public() reads only what a
--    password form shows (length, complexity, expiry) — no version, no audit data — so the change-password and reset pages
--    can show the live rules without a session. password_expiry_status(user) reports whether that user's password is expired
--    and when it expires, counted from local_credentials.set_at (the day the password was set); no row, or no expiry set,
--    is never expired.
-- 3. WRITER. admin_save_password_policy(config, reason, version) writes: System Admin, reason, step-up and If-Match, validated
--    (min 8..64, max 16..256, max longer than min, expiry 1..3650 days or null), audited (password_policy_update).
-- 4. WHERE IT APPLIES. The API reads the setting through PasswordPolicyService.effectivePolicy() and validates every new
--    password against it (POST /auth/local/password, POST /auth/local/password-reset/confirm); a temporary password is
--    generated against it too. An expired password makes must_change_password true at sign-in (UserStateService), so the user
--    is asked to change it before continuing. Passwords set before a change keep working until they are changed or expire.
-- No table. No permission, role or grant change.
-- Mirror: db/sql/9638_password_policy.sql (kept byte-identical).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('password.policy', '{"version": 0, "min_length": 12, "max_length": 128, "require_uppercase": false, "require_lowercase": false, "require_digit": false, "require_symbol": false, "expiry_days": null}'::jsonb,
        'Password policy: minimum and maximum length, complexity requirements, and expiry in days (null: never). See migration 9638.', now())
ON CONFLICT (key) DO NOTHING;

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
    'expiry_days', (s.value ->> 'expiry_days')::int)
  FROM public.settings s WHERE s.key = 'password.policy'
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
  IF d IS NULL OR set_at IS NULL THEN
    RETURN jsonb_build_object('expired', false, 'expires_at', NULL, 'days_left', NULL);
  END IF;
  exp := set_at + make_interval(days => d);
  RETURN jsonb_build_object('expired', exp < now(), 'expires_at', exp,
    'days_left', greatest(0, floor(extract(epoch FROM (exp - now())) / 86400))::int);
END $$;

CREATE OR REPLACE FUNCTION admin_save_password_policy(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur jsonb; v int; errs jsonb := '[]'::jsonb; before jsonb; after jsonb; kk text;
  min_len int; max_len int; exp_days int;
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
    IF kk NOT IN ('min_length', 'max_length', 'require_uppercase', 'require_lowercase', 'require_digit', 'require_symbol', 'expiry_days') THEN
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
  FOR kk IN SELECT unnest(ARRAY['require_uppercase', 'require_lowercase', 'require_digit', 'require_symbol']) LOOP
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
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  before := public.password_policy_json() - 'updated_at' - 'updated_by';
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('password.policy', jsonb_build_object('version', v + 1, 'min_length', min_len, 'max_length', max_len,
          'require_uppercase', p_config -> 'require_uppercase', 'require_lowercase', p_config -> 'require_lowercase',
          'require_digit', p_config -> 'require_digit', 'require_symbol', p_config -> 'require_symbol',
          'expiry_days', CASE WHEN exp_days IS NULL THEN 'null'::jsonb ELSE to_jsonb(exp_days) END),
          'Password policy: minimum and maximum length, complexity requirements, and expiry in days (null: never). See migration 9638.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.password_policy_json();
  PERFORM public.log_audit_write('password_policy_update', 'setting', 'password.policy', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['password_policy_json()', 'password_policy_public()', 'admin_save_password_policy(jsonb,text,integer)', 'password_expiry_status(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION password_policy_json(), password_policy_public(), admin_save_password_policy(jsonb, text, integer), password_expiry_status(uuid) TO pmis_app;
  END IF;
END $$;
