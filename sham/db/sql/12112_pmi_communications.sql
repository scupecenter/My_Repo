-- 12112_pmi_communications: stored settings for PMI/PRINCE2 communications and stakeholder engagement
-- Mirror: db/sql/12112_pmi_communications.sql (byte-identical).
-- One versioned document, off by default, guarded key, reason + If-Match +
-- audit on save. No new table, no parallel store: the one settings table.
-- RESET: configuration (KEEP).
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('notifications.pmi_communications', '{"enabled":false,"channels":["in_app"],"cadence_days":{"manage_closely":7,"keep_satisfied":14,"keep_informed":14,"monitor":30},"ack_required_quadrants":["manage_closely"],"escalation_sla_hours":48,"quiet_hours_respected":true,"fatigue_cap_per_day":10,"connect_thread_enabled":false,"ask_context_enabled":false,"mobile_enabled":false,"initiation":{"enabled":true,"plan_required":true,"min_stakeholders":1,"require_stakeholder_owner":true,"require_manage_closely_ack":true,"ai_draft_enabled":false,"notify_on_blocked":true}}'::jsonb, 'PMI/PRINCE2 communications and stakeholder engagement (migration 12112). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_pmi_communications ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_communications_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_communications_delete ON settings;
CREATE TRIGGER b_settings_pmi_communications BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'notifications.pmi_communications') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_communications_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.pmi_communications' OR NEW.key = 'notifications.pmi_communications') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_communications_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'notifications.pmi_communications') EXECUTE FUNCTION settings_guarded_keys();
CREATE OR REPLACE FUNCTION notifications_pmi_communications_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled":false,"channels":["in_app"],"cadence_days":{"manage_closely":7,"keep_satisfied":14,"keep_informed":14,"monitor":30},"ack_required_quadrants":["manage_closely"],"escalation_sla_hours":48,"quiet_hours_respected":true,"fatigue_cap_per_day":10,"connect_thread_enabled":false,"ask_context_enabled":false,"mobile_enabled":false,"initiation":{"enabled":true,"plan_required":true,"min_stakeholders":1,"require_stakeholder_owner":true,"require_manage_closely_ack":true,"ai_draft_enabled":false,"notify_on_blocked":true}}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'notifications.pmi_communications'), '{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION notifications_pmi_communications_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'notifications.pmi_communications';
  RETURN public.notifications_pmi_communications_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('notifications.pmi_communications'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_notifications_pmi_communications(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' OR jsonb_typeof(p_body -> 'channels') <> 'array' OR jsonb_typeof(p_body -> 'cadence_days') <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The settings body is not valid for notifications.pmi_communications.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('notifications.pmi_communications', public.notifications_pmi_communications_cfg(), 'PMI/PRINCE2 communications and stakeholder engagement (12112).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'notifications.pmi_communications' FOR UPDATE;
  cur := public.notifications_pmi_communications_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('notifications.pmi_communications') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur @> p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_body -> 'enabled', 'channels', p_body -> 'channels', 'cadence_days', p_body -> 'cadence_days', 'ack_required_quadrants', coalesce(p_body -> 'ack_required_quadrants', '["manage_closely"]'::jsonb), 'escalation_sla_hours', coalesce((p_body ->> 'escalation_sla_hours')::int, 48), 'quiet_hours_respected', coalesce((p_body ->> 'quiet_hours_respected')::boolean, true), 'fatigue_cap_per_day', coalesce((p_body ->> 'fatigue_cap_per_day')::int, 10), 'connect_thread_enabled', coalesce((p_body ->> 'connect_thread_enabled')::boolean, false), 'ask_context_enabled', coalesce((p_body ->> 'ask_context_enabled')::boolean, false), 'mobile_enabled', coalesce((p_body ->> 'mobile_enabled')::boolean, false), 'initiation', coalesce(p_body -> 'initiation', cur -> 'initiation')),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'notifications.pmi_communications';
  PERFORM public.log_audit_write('notifications_pmi_communications_update', 'setting', 'notifications.pmi_communications', cur, p_body, btrim(p_reason));
  RETURN public.notifications_pmi_communications_state();
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['notifications_pmi_communications_cfg()', 'notifications_pmi_communications_state()',
    'admin_set_notifications_pmi_communications(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION notifications_pmi_communications_state(),
      admin_set_notifications_pmi_communications(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
