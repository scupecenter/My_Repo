-- 12111_pmi_reporting: stored settings for PMI/PRINCE2 reporting: exception/checkpoint, official templates, sustainability report side
-- Mirror: db/sql/12111_pmi_reporting.sql (byte-identical).
-- One versioned document, off by default, guarded key, reason + If-Match +
-- audit on save. No new table, no parallel store: the one settings table.
-- RESET: configuration (KEEP).
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.pmi', '{"enabled":false,"templates_enabled":[],"checkpoint_cadence":"stage_gate","exception_requires_decision":true,"sustainability_requires_factor_ref":true,"dedupe_window_hours":24,"notify_channels":["in_app"],"ask_context_enabled":false,"mobile_enabled":false,"initiation_requires_quorum":true,"benefit_deviation_threshold_pct":10,"acceptance_requires_signoff":true,"sustainability_requires_business_case":true,"declaration_min_rate_pct":100,"supplier_min_coverage_pct":100}'::jsonb, 'PMI/PRINCE2 reporting: exception/checkpoint, official templates, sustainability report side (migration 12111). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_pmi_reporting ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_reporting_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_reporting_delete ON settings;
CREATE TRIGGER b_settings_pmi_reporting BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.pmi') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_reporting_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.pmi' OR NEW.key = 'reports.pmi') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_reporting_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.pmi') EXECUTE FUNCTION settings_guarded_keys();
CREATE OR REPLACE FUNCTION reports_pmi_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled":false,"templates_enabled":[],"checkpoint_cadence":"stage_gate","exception_requires_decision":true,"sustainability_requires_factor_ref":true,"dedupe_window_hours":24,"notify_channels":["in_app"],"ask_context_enabled":false,"mobile_enabled":false,"initiation_requires_quorum":true,"benefit_deviation_threshold_pct":10,"acceptance_requires_signoff":true,"sustainability_requires_business_case":true,"declaration_min_rate_pct":100,"supplier_min_coverage_pct":100}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'reports.pmi'), '{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION reports_pmi_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.pmi';
  RETURN public.reports_pmi_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.pmi'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_reports_pmi(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' OR jsonb_typeof(p_body -> 'templates_enabled') <> 'array' OR (p_body ->> 'checkpoint_cadence') NOT IN ('weekly','monthly','stage_gate') OR jsonb_typeof(p_body -> 'dedupe_window_hours') <> 'number' OR (p_body ->> 'dedupe_window_hours')::int NOT BETWEEN 1 AND 720 THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The settings body is not valid for reports.pmi.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.pmi', public.reports_pmi_cfg(), 'PMI/PRINCE2 reporting: exception/checkpoint, official templates, sustainability report side (12111).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.pmi' FOR UPDATE;
  cur := public.reports_pmi_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.pmi') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur @> p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_body -> 'enabled', 'templates_enabled', p_body -> 'templates_enabled', 'checkpoint_cadence', p_body ->> 'checkpoint_cadence', 'exception_requires_decision', coalesce((p_body ->> 'exception_requires_decision')::boolean, true), 'sustainability_requires_factor_ref', coalesce((p_body ->> 'sustainability_requires_factor_ref')::boolean, true), 'dedupe_window_hours', (p_body ->> 'dedupe_window_hours')::int, 'notify_channels', coalesce(p_body -> 'notify_channels', '["in_app"]'::jsonb), 'ask_context_enabled', coalesce((p_body ->> 'ask_context_enabled')::boolean, false), 'mobile_enabled', coalesce((p_body ->> 'mobile_enabled')::boolean, false), 'initiation_requires_quorum', coalesce((p_body ->> 'initiation_requires_quorum')::boolean, true), 'benefit_deviation_threshold_pct', coalesce((p_body ->> 'benefit_deviation_threshold_pct')::numeric, 10), 'acceptance_requires_signoff', coalesce((p_body ->> 'acceptance_requires_signoff')::boolean, true), 'sustainability_requires_business_case', coalesce((p_body ->> 'sustainability_requires_business_case')::boolean, true), 'declaration_min_rate_pct', coalesce((p_body ->> 'declaration_min_rate_pct')::numeric, 100), 'supplier_min_coverage_pct', coalesce((p_body ->> 'supplier_min_coverage_pct')::numeric, 100)),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'reports.pmi';
  PERFORM public.log_audit_write('reports_pmi_update', 'setting', 'reports.pmi', cur, p_body, btrim(p_reason));
  RETURN public.reports_pmi_state();
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['reports_pmi_cfg()', 'reports_pmi_state()',
    'admin_set_reports_pmi(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_pmi_state(),
      admin_set_reports_pmi(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
