-- 202701020105_security_http_exceptions_cors_env: SEC27-05..08 local-merge completion on the
-- existing `security.http` setting (202701020101) and its one door admin_set_http_security.
-- Mirror: db/sql/202701020105_security_http_exceptions_cors_env.sql (byte-identical).
--
-- WHAT THIS ADDS (no second settings store, no new table):
--   1. admin_set_http_security redefined: the 99998 keys (header_exceptions,
--      cors_environments, guard_exception, security_log_alert_min_severity,
--      security_log_alerts_enabled, security_log_export_requires_step_up) are validated
--      at the door; absent keys take the safe defaults so an older API keeps working.
--      Header exceptions are documented, path-scoped, unique-id and expire within
--      30 days; the guard exception within 14 days; production CORS origins are
--      https and never localhost; every environment starts with no origins.
--   2. log_project_visible(project): unified-log project scope (System Admin, a full
--      audit reader, or a project member); outside scope answers nothing.
--   3. security_alerts rule check gains dangerous_log_event (the unified log's
--      dangerous-event alert, deduped by sec_alert_raise; same table/notifications).
--   4. The settings-registry row for security.http gains the new defaults/keys.
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp,
-- EXECUTE revoked from PUBLIC, owned by sham_definer.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION admin_set_http_security(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; o text; k text; e jsonb; env text; c jsonb; exp timestamptz;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the headers, CORS and production guard settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wfe_err1('/value', 'required', 'The complete headers, CORS and production guard settings are required.');
  END IF;
  -- 99998 keys are optional at the door (an older API keeps working); absent means the safe default.
  p_value := jsonb_build_object(
      'header_exceptions', '[]'::jsonb,
      'cors_environments', '{"production":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600},"staging":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600},"development":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600}}'::jsonb,
      'guard_exception', 'null'::jsonb,
      'security_log_alert_min_severity', 'high',
      'security_log_alerts_enabled', true,
      'security_log_export_requires_step_up', true) || p_value;
  FOREACH k IN ARRAY ARRAY['cors_origins','permissions_policy','coop','coep','corp','cors_max_age_seconds',
      'cors_allow_credentials','security_log_default_source','security_log_page_size','production_guard_enabled',
      'guard_require_https_cors','guard_require_secure_cookie','guard_require_https_base_url','guard_forbid_weak_headers'] LOOP
    IF NOT (p_value ? k) THEN PERFORM public.wfe_err1('/' || k, 'required', k || ' is required.'); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS kk WHERE kk NOT IN ('cors_origins','permissions_policy','coop','coep','corp',
      'cors_max_age_seconds','cors_allow_credentials','security_log_default_source','security_log_page_size','production_guard_enabled',
      'guard_require_https_cors','guard_require_secure_cookie','guard_require_https_base_url','guard_forbid_weak_headers',
      'header_exceptions','cors_environments','guard_exception','security_log_alert_min_severity','security_log_alerts_enabled','security_log_export_requires_step_up')) THEN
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
  -- 202701020105: documented expiring header exceptions (path-scoped, at most 30 days, unique ids).
  IF jsonb_typeof(p_value -> 'header_exceptions') <> 'array' OR jsonb_array_length(p_value -> 'header_exceptions') > 20 THEN
    PERFORM public.wfe_err1('/header_exceptions', 'invalid', 'header_exceptions is a list of at most 20 documented exceptions.');
  END IF;
  IF (SELECT count(*) FROM (SELECT DISTINCT x ->> 'id' FROM jsonb_array_elements(p_value -> 'header_exceptions') x) d)
       <> jsonb_array_length(p_value -> 'header_exceptions') THEN
    PERFORM public.wfe_err1('/header_exceptions', 'invalid', 'Header exception ids are unique.');
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_value -> 'header_exceptions') LOOP
    IF jsonb_typeof(e) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(e) AS kk WHERE kk NOT IN ('id','target','value','path_prefix','reason','expires_at'))
       OR (e ->> 'id') !~ '^[A-Za-z0-9._-]{3,64}$'
       OR (e ->> 'target') NOT IN ('accelerometer','ambient-light-sensor','autoplay','battery','camera','clipboard-read','clipboard-write','display-capture','encrypted-media','fullscreen','gamepad','geolocation','gyroscope','hid','idle-detection','local-fonts','magnetometer','microphone','midi','payment','picture-in-picture','publickey-credentials-get','screen-wake-lock','serial','speaker-selection','storage-access','usb','web-share','window-management','xr-spatial-tracking','coop','coep','corp')
       OR length(coalesce(e ->> 'value','')) NOT BETWEEN 1 AND 200
       OR (e ->> 'path_prefix') !~ '^/[A-Za-z0-9/_.-~%]*$'
       OR length(btrim(coalesce(e ->> 'reason',''))) < 10 THEN
      PERFORM public.wfe_err1('/header_exceptions', 'invalid', 'Every header exception needs a unique id, a target, a value, a plain path prefix and a documented reason.');
    END IF;
    BEGIN exp := (e ->> 'expires_at')::timestamptz;
    EXCEPTION WHEN others THEN PERFORM public.wfe_err1('/header_exceptions', 'invalid', 'expires_at is a date-time.'); END;
    IF exp <= now() OR exp > now() + interval '30 days' THEN
      PERFORM public.wfe_err1('/header_exceptions', 'invalid', 'A header exception expires in the future, at most 30 days from now.');
    END IF;
  END LOOP;
  -- 202701020105: CORS per environment (empty by default; production https, never localhost).
  IF jsonb_typeof(p_value -> 'cors_environments') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value -> 'cors_environments') AS kk WHERE kk NOT IN ('production','staging','development')) THEN
    PERFORM public.wfe_err1('/cors_environments', 'invalid', 'cors_environments holds production, staging and development only.');
  END IF;
  FOREACH env IN ARRAY ARRAY['production','staging','development'] LOOP
    c := p_value -> 'cors_environments' -> env;
    IF c IS NULL OR jsonb_typeof(c) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(c) AS kk WHERE kk NOT IN ('origins','methods','allowed_headers','exposed_headers','credentials','max_age_seconds'))
       OR jsonb_typeof(c -> 'origins') <> 'array' OR jsonb_array_length(c -> 'origins') > 50
       OR jsonb_typeof(c -> 'methods') <> 'array' OR jsonb_array_length(c -> 'methods') NOT BETWEEN 1 AND 7
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c -> 'methods') m WHERE m NOT IN ('GET','POST','PUT','PATCH','DELETE','OPTIONS','HEAD'))
       OR jsonb_typeof(c -> 'allowed_headers') <> 'array' OR jsonb_array_length(c -> 'allowed_headers') > 30
       OR jsonb_typeof(c -> 'exposed_headers') <> 'array' OR jsonb_array_length(c -> 'exposed_headers') > 30
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c -> 'allowed_headers') h WHERE h !~ '^[a-z0-9!#$%&''*+.^_`|~-]{1,64}$')
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c -> 'exposed_headers') h WHERE h !~ '^[a-z0-9!#$%&''*+.^_`|~-]{1,64}$')
       OR jsonb_typeof(c -> 'credentials') <> 'boolean'
       OR jsonb_typeof(c -> 'max_age_seconds') <> 'number'
       OR (c ->> 'max_age_seconds')::numeric <> floor((c ->> 'max_age_seconds')::numeric)
       OR (c ->> 'max_age_seconds')::numeric NOT BETWEEN 0 AND 86400
       OR ((c ->> 'credentials')::boolean AND (c ->> 'max_age_seconds')::numeric > 7200) THEN
      PERFORM public.wfe_err1('/cors_environments/' || env, 'invalid', 'A CORS environment holds exact origins, methods, allowed/exposed headers, credentials and max-age (at most 7200 with credentials).');
    END IF;
    FOR o IN SELECT jsonb_array_elements_text(c -> 'origins') LOOP
      IF o !~ '^https?://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$' OR o LIKE '%..%' THEN
        PERFORM public.wfe_err1('/cors_environments/' || env || '/origins', 'invalid', 'Every CORS origin is one exact origin (https://host[:port], no wildcard, no path).');
      END IF;
      IF env = 'production' AND (o !~ '^https://' OR o ~ '^https?://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$') THEN
        PERFORM public.wfe_err1('/cors_environments/production/origins', 'invalid', 'Production CORS origins are https and never localhost.');
      END IF;
      IF env = 'staging' AND o !~ '^https://' AND o !~ '^http://(localhost|127\.0\.0\.1)(:[0-9]{1,5})?$' THEN
        PERFORM public.wfe_err1('/cors_environments/staging/origins', 'invalid', 'Staging CORS origins are https (http only for localhost).');
      END IF;
    END LOOP;
    IF (SELECT count(*) FROM (SELECT DISTINCT jsonb_array_elements_text(c -> 'origins')) d) <> jsonb_array_length(c -> 'origins') THEN
      PERFORM public.wfe_err1('/cors_environments/' || env || '/origins', 'invalid', 'A CORS origin is listed twice.');
    END IF;
  END LOOP;
  -- 202701020105: documented production-guard exception, at most 14 days.
  IF jsonb_typeof(p_value -> 'guard_exception') NOT IN ('null','object') THEN
    PERFORM public.wfe_err1('/guard_exception', 'invalid', 'guard_exception is null or a documented exception.');
  END IF;
  IF jsonb_typeof(p_value -> 'guard_exception') = 'object' THEN
    e := p_value -> 'guard_exception';
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(e) AS kk WHERE kk NOT IN ('reason','expires_at'))
       OR length(btrim(coalesce(e ->> 'reason',''))) < 10 THEN
      PERFORM public.wfe_err1('/guard_exception', 'invalid', 'The guard exception needs a documented reason.');
    END IF;
    BEGIN exp := (e ->> 'expires_at')::timestamptz;
    EXCEPTION WHEN others THEN PERFORM public.wfe_err1('/guard_exception', 'invalid', 'expires_at is a date-time.'); END;
    IF exp <= now() OR exp > now() + interval '14 days' THEN
      PERFORM public.wfe_err1('/guard_exception', 'invalid', 'The guard exception expires in the future, at most 14 days from now.');
    END IF;
  END IF;
  IF (p_value ->> 'security_log_alert_min_severity') NOT IN ('info','low','medium','high','critical')
     OR jsonb_typeof(p_value -> 'security_log_alerts_enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'security_log_export_requires_step_up') <> 'boolean' THEN
    PERFORM public.wfe_err1('/security_log_alert_min_severity', 'invalid', 'Unified-log alert severity and switches are invalid.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'security.http' FOR UPDATE;
  cur := public.http_security_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur -> 'stored') = p_value THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings in force.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('security.http', p_value,
          'Browser security headers, exact CORS origins, unified security-log defaults and production guard switches (SEC27-05..08, migrations 202701020101/99998). Changed only through admin_set_http_security.',
          public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  res := public.http_security_state();
  PERFORM public.log_audit_write('http_security_update', 'setting', 'security.http',
    cur -> 'stored', p_value, btrim(p_reason));
  RETURN res;
END $$;


-- Unified-log project scope: a System Admin, a full audit reader, or a member of
-- the project. A project filter outside that scope answers nothing (no leak by counting).
CREATE OR REPLACE FUNCTION log_project_visible(p_project uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL OR p_project IS NULL THEN RETURN false; END IF;
  IF coalesce(public.app_actor_is_system_admin(), false) THEN RETURN true; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'log_audit_scope') THEN
    BEGIN
      IF EXISTS (SELECT 1 FROM public.log_audit_scope(a) s WHERE s.module_key IS NULL AND s.region_id IS NULL) THEN RETURN true; END IF;
    EXCEPTION WHEN undefined_function THEN NULL;
    END;
  END IF;
  IF to_regclass('public.project_members') IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project AND m.user_id = a);
END $$;

-- Dangerous unified-log events join the existing security alerts (same table,
-- same notifications; no second alert log).
DO $$
DECLARE def text;
BEGIN
  IF to_regclass('public.security_alerts') IS NULL THEN RETURN; END IF;
  SELECT pg_get_constraintdef(c.oid) INTO def FROM pg_constraint c
   WHERE c.conrelid = 'public.security_alerts'::regclass AND c.conname = 'security_alerts_rule_check';
  IF def IS NOT NULL AND def NOT LIKE '%dangerous_log_event%' THEN
    def := replace(def, 'CHECK ((rule = ANY (ARRAY[', 'CHECK ((rule = ANY (ARRAY[''dangerous_log_event''::text, ');
    def := replace(def, 'CHECK (rule IN (', 'CHECK (rule IN (''dangerous_log_event'', ');
    ALTER TABLE public.security_alerts DROP CONSTRAINT security_alerts_rule_check;
    EXECUTE 'ALTER TABLE public.security_alerts ADD CONSTRAINT security_alerts_rule_check ' || def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_set_http_security(jsonb,text,integer)', 'log_project_visible(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_http_security(jsonb, text, integer), log_project_visible(uuid) TO sham_app;
  END IF;
END $$;

UPDATE public.settings_registry SET
  default_value = default_value || '{"header_exceptions":[],"cors_environments":{"production":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600},"staging":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600},"development":{"origins":[],"methods":["GET","POST","PUT","PATCH","DELETE"],"allowed_headers":["authorization","content-type","if-match","idempotency-key","x-request-id","x-csrf-token","x-step-up"],"exposed_headers":["etag","x-request-id"],"credentials":false,"max_age_seconds":600}},"guard_exception":null,"security_log_alert_min_severity":"high","security_log_alerts_enabled":true,"security_log_export_requires_step_up":true}'::jsonb,
  validation = '{"required_keys":["cors_origins","permissions_policy","coop","coep","corp","cors_max_age_seconds","cors_allow_credentials","security_log_default_source","security_log_page_size","production_guard_enabled","guard_require_https_cors","guard_require_secure_cookie","guard_require_https_base_url","guard_forbid_weak_headers","header_exceptions","cors_environments","guard_exception","security_log_alert_min_severity","security_log_alerts_enabled","security_log_export_requires_step_up"]}'::jsonb,
  updated_at = now()
WHERE key = 'security.http';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('http_security_exceptions_cors_env_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99998, 'setting', 'security.http',
          'keys', jsonb_build_array('header_exceptions','cors_environments','guard_exception',
            'security_log_alert_min_severity','security_log_alerts_enabled','security_log_export_requires_step_up'),
          'read', 'http_security_state', 'write', 'admin_set_http_security'),
        'Documented expiring header exceptions, per-environment CORS, a documented guard exception and unified-log alert/export settings join security.http (SEC27-05..08, migration 202701020105).');
