-- 8030 (AUTO-ACT, SMTP / VAPID / JOBS_ENABLED): Settings switches for the three server integrations. Additive: one setting, four functions; no table, column, permission key,
-- role or RLS change.
-- Mirror: db/sql/8030_integration_switches.sql (kept byte-identical).
--
-- WHAT. SMTP mail sending, Web Push sending and the background jobs are configured on the server (SMTP_HOST, VAPID_* and JOBS_ENABLED in the environment: secrets and the
-- decision to run a process stay with the operator, nothing here activates a server). This adds the admin's own switch for each, in Settings: `integrations.switches` =
-- {"smtp": false, "web_push": false, "jobs": false}. A switch that is off HOLDS that integration even when the server is configured: queued mail waits (it is not claimed, not
-- logged away), no push is sent, no daily or hourly job step runs. A switch an admin turns on changes nothing by itself: the server configuration is still needed on top.
-- DEFAULT. OFF for all three: nothing runs until an admin turns it on in Settings (owner decision: activation of SMTP, VAPID and the jobs stays locked until then).
-- NOTE for an installation that already runs mail or jobs: after this migration they are held until an admin switches them on (Settings > Logs > Schedules).
-- WHO. admin_set_integration_switches: System Admin or a settings delegate for all regions, reason, If-Match version, audit `integration_switches_update`.
-- READ. integration_switch_allowed(key) is what the mail worker, the push sender and the job runner call (no signed-in person there); a missing or unreadable setting reads off.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('integrations.switches', '{"smtp": false, "web_push": false, "jobs": false}'::jsonb,
        'AUTO-ACT: the admin switches of the server integrations (smtp, web_push, jobs). Off by default; off holds that integration even when the server is configured; on changes nothing by itself.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION integration_switch_allowed(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  -- grant-gate: a signed-in actor (the Settings screen), or the signed integration_gate job context (the mail worker, the push sender and the job runner read it through IntegrationGateService), or a superuser session.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_gate')
     AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'integration_switch_allowed: signed-in actor or integration_gate job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_key IS NULL OR p_key NOT IN ('smtp', 'web_push', 'jobs') THEN RETURN false; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.switches';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR jsonb_typeof(v -> p_key) IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
  RETURN (v ->> p_key)::boolean;
END $$;

CREATE OR REPLACE FUNCTION integration_switches_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'integrations.switches';
  RETURN jsonb_build_object('smtp', public.integration_switch_allowed('smtp'), 'web_push', public.integration_switch_allowed('web_push'),
    'jobs', public.integration_switch_allowed('jobs'), 'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('integrations.switches'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_integration_switches(p_smtp boolean, p_web_push boolean, p_jobs boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_smtp IS NULL OR p_web_push IS NULL OR p_jobs IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/smtp', 'required', 'Yes or no for each switch.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.switches', '{"smtp": false, "web_push": false, "jobs": false}'::jsonb, 'AUTO-ACT: the admin switches of the server integrations.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.switches' FOR UPDATE;
  cur := public.integration_switches_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'smtp')::boolean = p_smtp AND (cur ->> 'web_push')::boolean = p_web_push AND (cur ->> 'jobs')::boolean = p_jobs THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These values are already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('smtp', p_smtp, 'web_push', p_web_push, 'jobs', p_jobs), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.switches';
  res := public.integration_switches_json();
  PERFORM public.log_audit_write('integration_switches_update', 'setting', 'integrations.switches',
    jsonb_build_object('smtp', cur -> 'smtp', 'web_push', cur -> 'web_push', 'jobs', cur -> 'jobs'),
    jsonb_build_object('smtp', res -> 'smtp', 'web_push', res -> 'web_push', 'jobs', res -> 'jobs'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_integ_sw ON settings;
DROP TRIGGER IF EXISTS b_settings_integ_sw_update ON settings;
DROP TRIGGER IF EXISTS b_settings_integ_sw_delete ON settings;
CREATE TRIGGER b_settings_integ_sw BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'integrations.switches') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_integ_sw_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.switches' OR NEW.key = 'integrations.switches') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_integ_sw_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'integrations.switches') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['integration_switch_allowed(text)', 'integration_switches_json()', 'admin_set_integration_switches(boolean, boolean, boolean, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION integration_switch_allowed(text), integration_switches_json(), admin_set_integration_switches(boolean, boolean, boolean, text, integer) TO pmis_app;
  END IF;
END $$;
