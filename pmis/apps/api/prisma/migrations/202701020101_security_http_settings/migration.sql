-- 202701020101_security_http_settings: SEC27-05..08 on one Settings screen (Settings > Security >
-- Headers, CORS and production guard), backed by the database setting `security.http`.
-- Mirror: db/sql/202701020101_security_http_settings.sql (byte-identical).
--
-- WHY. The headers/CORS/production-guard values shipped as environment/installer answers only;
-- the owner ordered a full Settings screen with safe values instead. The environment stays the
-- bootstrap fallback until an administrator saves the screen once (no seed row, so an upgrade
-- never overrides installer answers); from then on the stored setting wins, field by field,
-- and a save applies without a restart.
--
-- WHAT THIS ADDS (the settings-engine shape of security.options, 1121 + registry 9639/9976;
-- no second settings store, no new table):
--   1. The guarded key `security.http` (settings_guarded_keys triggers, like security.options):
--      it changes only through admin_set_http_security.
--   2. http_security_cfg(): the stored value or NULL, for the runtime middleware and the
--      unified-log defaults. No actor needed: every value it returns is already served to
--      browsers in response headers; nothing secret is stored here.
--   3. http_security_state(): the read door for any signed-in user (stored value, version,
--      can_edit). The API merges it over the environment bootstrap and adds the guard state.
--   4. admin_set_http_security(p_value, p_reason, p_version): the write door. System Admin
--      only, a reason of 3+ characters, the version (If-Match, precondition_failed), strict
--      value validation, one audit row http_security_update with before and after. The
--      step-up and the production-guard refusal are enforced by the API.
--   5. The central settings-registry row (9639): safe defaults, global scope, editor labels
--      in Arabic and English, audit policy (reason + step-up + confirm) and consumers.
--
-- Safe defaults (registry default_value): no CORS origins, the shipped Permissions-Policy,
-- COOP same-origin, COEP credentialless, CORP same-origin, preflight cache 600 s, credentials
-- on for listed origins, unified log opens on all/50, every production-guard check on.
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked
-- from PUBLIC, owned by sham_definer.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;

DROP TRIGGER IF EXISTS b_settings_security_http ON settings;
DROP TRIGGER IF EXISTS b_settings_security_http_update ON settings;
DROP TRIGGER IF EXISTS b_settings_security_http_delete ON settings;
CREATE TRIGGER b_settings_security_http BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.http') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_http_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.http' OR NEW.key = 'security.http') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_http_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.http') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value as saved, or NULL while the screen was never saved (bootstrap applies).
CREATE OR REPLACE FUNCTION http_security_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.http';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN NULL; END IF;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION http_security_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.http';
  RETURN jsonb_build_object(
    'stored', CASE WHEN s.key IS NULL OR jsonb_typeof(s.value) <> 'object' THEN 'null'::jsonb ELSE s.value END,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.http'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_http_security(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; o text; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the headers, CORS and production guard settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wfe_err1('/value', 'required', 'The complete headers, CORS and production guard settings are required.');
  END IF;
  FOREACH k IN ARRAY ARRAY['cors_origins','permissions_policy','coop','coep','corp','cors_max_age_seconds',
      'cors_allow_credentials','security_log_default_source','security_log_page_size','production_guard_enabled',
      'guard_require_https_cors','guard_require_secure_cookie','guard_require_https_base_url','guard_forbid_weak_headers'] LOOP
    IF NOT (p_value ? k) THEN PERFORM public.wfe_err1('/' || k, 'required', k || ' is required.'); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS kk WHERE kk NOT IN ('cors_origins','permissions_policy','coop','coep','corp',
      'cors_max_age_seconds','cors_allow_credentials','security_log_default_source','security_log_page_size','production_guard_enabled',
      'guard_require_https_cors','guard_require_secure_cookie','guard_require_https_base_url','guard_forbid_weak_headers')) THEN
    PERFORM public.wfe_err1('/value', 'unknown_field', 'An unknown setting was sent.');
  END IF;
  IF jsonb_typeof(p_value -> 'cors_origins') <> 'array' OR jsonb_array_length(p_value -> 'cors_origins') > 50 THEN
    PERFORM public.wfe_err1('/cors_origins', 'invalid', 'cors_origins is a list of at most 50 exact origins.');
  END IF;
  FOR o IN SELECT jsonb_array_elements_text(p_value -> 'cors_origins') LOOP
    IF o !~ '^https?://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' OR o LIKE '%..%' THEN
      PERFORM public.wfe_err1('/cors_origins', 'invalid', 'Every CORS origin is one exact origin (https://host[:port], no wildcard, no path).');
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM (SELECT DISTINCT jsonb_array_elements_text(p_value -> 'cors_origins')) d)
       <> jsonb_array_length(p_value -> 'cors_origins') THEN
    PERFORM public.wfe_err1('/cors_origins', 'invalid', 'A CORS origin is listed twice.');
  END IF;
  IF jsonb_typeof(p_value -> 'permissions_policy') <> 'string'
     OR length(p_value ->> 'permissions_policy') NOT BETWEEN 1 AND 1000
     OR (p_value ->> 'permissions_policy') ~ '[<>"$\\`\r\n]' THEN
    PERFORM public.wfe_err1('/permissions_policy', 'invalid', 'permissions_policy is at most 1000 characters with no <, >, quotes, $, backslash, backtick or line breaks (or "off").');
  END IF;
  IF (p_value ->> 'coop') NOT IN ('same-origin','same-origin-allow-popups','unsafe-none','off') THEN
    PERFORM public.wfe_err1('/coop', 'invalid', 'coop is same-origin, same-origin-allow-popups, unsafe-none or off.');
  END IF;
  IF (p_value ->> 'coep') NOT IN ('require-corp','credentialless','unsafe-none','off') THEN
    PERFORM public.wfe_err1('/coep', 'invalid', 'coep is require-corp, credentialless, unsafe-none or off.');
  END IF;
  IF (p_value ->> 'corp') NOT IN ('same-origin','same-site','cross-origin','off') THEN
    PERFORM public.wfe_err1('/corp', 'invalid', 'corp is same-origin, same-site, cross-origin or off.');
  END IF;
  IF jsonb_typeof(p_value -> 'cors_max_age_seconds') <> 'number'
     OR (p_value ->> 'cors_max_age_seconds')::numeric <> floor((p_value ->> 'cors_max_age_seconds')::numeric)
     OR (p_value ->> 'cors_max_age_seconds')::numeric NOT BETWEEN 0 AND 86400 THEN
    PERFORM public.wfe_err1('/cors_max_age_seconds', 'invalid', 'cors_max_age_seconds is a whole number of seconds, 0 to 86400.');
  END IF;
  IF (p_value ->> 'security_log_default_source') NOT IN ('all','audit','security') THEN
    PERFORM public.wfe_err1('/security_log_default_source', 'invalid', 'security_log_default_source is all, audit or security.');
  END IF;
  IF jsonb_typeof(p_value -> 'security_log_page_size') <> 'number'
     OR (p_value ->> 'security_log_page_size')::numeric <> floor((p_value ->> 'security_log_page_size')::numeric)
     OR (p_value ->> 'security_log_page_size')::numeric NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wfe_err1('/security_log_page_size', 'invalid', 'security_log_page_size is a whole number, 1 to 200.');
  END IF;
  FOREACH k IN ARRAY ARRAY['cors_allow_credentials','production_guard_enabled','guard_require_https_cors',
      'guard_require_secure_cookie','guard_require_https_base_url','guard_forbid_weak_headers'] LOOP
    IF jsonb_typeof(p_value -> k) <> 'boolean' THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    END IF;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'security.http' FOR UPDATE;
  cur := public.http_security_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'stored') = p_value THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings in force.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('security.http', p_value,
          'Browser security headers, exact CORS origins, unified security-log defaults and production guard switches (SEC27-05..08, migration 202701020101). Changed only through admin_set_http_security.',
          public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  res := public.http_security_state();
  PERFORM public.log_audit_write('http_security_update', 'setting', 'security.http',
    cur -> 'stored', p_value, btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['http_security_cfg()', 'http_security_state()', 'admin_set_http_security(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION http_security_cfg(), http_security_state(), admin_set_http_security(jsonb, text, integer) TO sham_app;
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.http', 'security', 'object',
   '{"cors_origins":[],"permissions_policy":"camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), clipboard-write=(self), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), midi=(), accelerometer=(), gyroscope=(), magnetometer=(), autoplay=(), encrypted-media=(), picture-in-picture=(), web-share=(), xr-spatial-tracking=()","coop":"same-origin","coep":"credentialless","corp":"same-origin","cors_max_age_seconds":600,"cors_allow_credentials":true,"security_log_default_source":"all","security_log_page_size":50,"production_guard_enabled":true,"guard_require_https_cors":true,"guard_require_secure_cookie":true,"guard_require_https_base_url":true,"guard_forbid_weak_headers":true}'::jsonb,
   'admin_set_http_security', '/settings/security-http',
   'Browser security headers (Permissions-Policy, COOP/COEP/CORP), exact CORS origins (empty by default), unified security-log defaults and production guard switches of Settings > Security > Headers, CORS and production guard (SEC27-05..08). The environment/installer answers are the bootstrap fallback until the screen is saved once.',
   'security http settings (202701020101): key declared with its safe defaults, no seed row so installer answers keep applying until the first save', now(), ARRAY['global'],
   '{"required_keys":["cors_origins","permissions_policy","coop","coep","corp","cors_max_age_seconds","cors_allow_credentials","security_log_default_source","security_log_page_size","production_guard_enabled","guard_require_https_cors","guard_require_secure_cookie","guard_require_https_base_url","guard_forbid_weak_headers"]}'::jsonb,
   '{"control":"json","section":"security/http","label_en":"Headers, CORS and production guard","label_ar":"الترويسات وCORS وحارس الإنتاج","order":192}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/security/http","en":"Headers, CORS and production guard settings","ar":"إعدادات الترويسات وCORS وحارس الإنتاج"},{"surface":"api","route":"http_middleware","en":"Security headers and CORS on every answer","ar":"ترويسات الأمان وCORS على كل رد"},{"surface":"api","route":"security-audit-log","en":"Unified security log defaults","ar":"افتراضيات سجل الأمان الموحد"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('http_security_settings_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9977, 'setting', 'security.http',
          'read', 'http_security_state', 'write', 'admin_set_http_security', 'runtime', 'http_security_cfg',
          'audit', jsonb_build_array('http_security_update')),
        'Headers, CORS, security-log defaults and the production guard are a full Settings screen (SEC27-05..08, migration 202701020101).');
