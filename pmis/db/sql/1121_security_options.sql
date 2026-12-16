-- 1121: two security options in Settings, scan and policy ON by default.
--
-- WHY. The upload malware scan and the Content-Security-Policy become options an administrator turns on in Settings > Security > Scan and page policy. The scan starts OFF; the page policy starts enforced (csp_enforce: true).
-- OFF for the policy means report-only. The policy switch flips the served header on the server: the API writes the mode to the state file and the systemd
-- unit (sham-pmis-csp.path) applies it to the nginx include. While an option is off the Settings screen shows an administrator notice. Nothing is deleted, no
-- permission or role is changed, no sign-in changes.
--
-- WHAT THIS ADDS.
--   1. The setting security.options = {"malware_scan": true, "csp_enforce": true}, guarded by settings_guarded_keys (0072) like security.locks (0290): it changes
--      only through admin_set_security_options.
--   2. security_options_cfg(): the sanitised setting (a missing or wrong-typed key reads as false = off).
--   3. security_option_active(p_key): true when one option is on. The upload path reads 'malware_scan' with it. Granted to pmis_app: it reveals one boolean the UI also reads.
--   4. security_options_state(): the read door for any signed-in user.
--   5. admin_set_security_options(p_malware_scan, p_csp_enforce, p_reason, p_version): the write door. System Admin only, a reason of 3+ characters, the version
--      (If-Match, precondition_failed), one audit row security_options_update with before and after. The step-up is enforced by the API.
--
-- Function rules: SECURITY DEFINER, search_path = pg_catalog, public, pg_temp, EXECUTE revoked from PUBLIC, owned by pmis_definer. No new table.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('security.options', '{"malware_scan": true, "csp_enforce": true}'::jsonb,
        'Upload malware scan (on by default at install) and page policy enforcement (on by default) (1121). Changed only through admin_set_security_options.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_security_options ON settings;
DROP TRIGGER IF EXISTS b_settings_security_options_update ON settings;
DROP TRIGGER IF EXISTS b_settings_security_options_delete ON settings;
CREATE TRIGGER b_settings_security_options BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'security.options') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_options_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.options' OR NEW.key = 'security.options') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_security_options_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'security.options') EXECUTE FUNCTION settings_guarded_keys();

-- The setting as stored, sanitised: anything that is not a boolean true reads as off.
CREATE OR REPLACE FUNCTION security_options_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'security.options';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'malware_scan', CASE WHEN jsonb_typeof(v -> 'malware_scan') = 'boolean' THEN (v ->> 'malware_scan')::boolean ELSE true END,
    'csp_enforce', CASE WHEN jsonb_typeof(v -> 'csp_enforce') = 'boolean' THEN (v ->> 'csp_enforce')::boolean ELSE true END);
END $$;

-- One option: true when it is on. An unknown key is an error, so a typo in a caller never reads as "off".
CREATE OR REPLACE FUNCTION security_option_active(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.security_options_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  IF p_key IS NULL OR NOT (c ? p_key) THEN RAISE EXCEPTION 'unknown security option' USING ERRCODE = 'invalid_parameter_value'; END IF;
  RETURN (c ->> p_key)::boolean;
END $$;

CREATE OR REPLACE FUNCTION security_options_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.security_options_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'security.options';
  RETURN jsonb_build_object(
    'malware_scan', c -> 'malware_scan',
    'csp_enforce', c -> 'csp_enforce',
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('security.options'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_security_options(p_malware_scan boolean, p_csp_enforce boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the scan and page policy options.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_malware_scan IS NULL THEN PERFORM public.wfe_err1('/malware_scan', 'required', 'Say whether the upload scan is on.'); END IF;
  IF p_csp_enforce IS NULL THEN PERFORM public.wfe_err1('/csp_enforce', 'required', 'Say whether the page policy is enforced.'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('security.options', '{"malware_scan": true, "csp_enforce": true}'::jsonb,
          'Upload malware scan (on by default at install) and page policy enforcement (on by default) (1121). Changed only through admin_set_security_options.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'security.options' FOR UPDATE;
  cur := public.security_options_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'malware_scan')::boolean = p_malware_scan AND (cur ->> 'csp_enforce')::boolean = p_csp_enforce THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the options in force.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('malware_scan', p_malware_scan, 'csp_enforce', p_csp_enforce),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'security.options';
  res := public.security_options_state();
  PERFORM public.log_audit_write('security_options_update', 'setting', 'security.options',
    jsonb_build_object('malware_scan', cur -> 'malware_scan', 'csp_enforce', cur -> 'csp_enforce'),
    jsonb_build_object('malware_scan', res -> 'malware_scan', 'csp_enforce', res -> 'csp_enforce'), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['security_options_cfg()', 'security_option_active(text)', 'security_options_state()', 'admin_set_security_options(boolean,boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION security_option_active(text), security_options_state(), admin_set_security_options(boolean, boolean, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION security_options_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('security_options_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'security.options', 'malware_scan', true, 'csp_enforce', true,
          'read', 'security_options_state', 'write', 'admin_set_security_options', 'check', 'security_option_active', 'audit', jsonb_build_array('security_options_update')),
        'Upload malware scan and page policy enforcement are Settings options: the scan and the page policy are on by default (migration 1121).');
