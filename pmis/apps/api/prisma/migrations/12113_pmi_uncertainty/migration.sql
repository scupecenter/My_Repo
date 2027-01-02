-- 12113_pmi_uncertainty: stored settings for PMI uncertainty simulation (dry, baseline never changed)
-- Mirror: db/sql/12113_pmi_uncertainty.sql (byte-identical).
-- One versioned document, off by default, guarded key, reason + If-Match +
-- audit on save. No new table, no parallel store: the one settings table.
-- RESET: configuration (KEEP).
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.pmi_uncertainty', '{"enabled":false,"default_iterations":2000,"max_iterations":20000,"max_drivers":200,"confidence_levels":[50,80,90],"default_confidence":80,"distribution":"beta_pert","sensitivity_enabled":true,"ask_context_enabled":false,"mobile_enabled":false,"notify_on_breach":false}'::jsonb, 'PMI uncertainty simulation (dry, baseline never changed) (migration 12113). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_pmi_uncertainty ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_uncertainty_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmi_uncertainty_delete ON settings;
CREATE TRIGGER b_settings_pmi_uncertainty BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.pmi_uncertainty') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_uncertainty_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.pmi_uncertainty' OR NEW.key = 'pmo.pmi_uncertainty') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmi_uncertainty_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.pmi_uncertainty') EXECUTE FUNCTION settings_guarded_keys();
CREATE OR REPLACE FUNCTION pmo_pmi_uncertainty_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled":false,"default_iterations":2000,"max_iterations":20000,"max_drivers":200,"confidence_levels":[50,80,90],"default_confidence":80,"distribution":"beta_pert","sensitivity_enabled":true,"ask_context_enabled":false,"mobile_enabled":false,"notify_on_breach":false}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'pmo.pmi_uncertainty'), '{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION pmo_pmi_uncertainty_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.pmi_uncertainty';
  RETURN public.pmo_pmi_uncertainty_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('pmo.pmi_uncertainty'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_pmo_pmi_uncertainty(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object' OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' OR (p_body ->> 'distribution') NOT IN ('triangular','beta_pert') THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The settings body is not valid for pmo.pmi_uncertainty.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.pmi_uncertainty', public.pmo_pmi_uncertainty_cfg(), 'PMI uncertainty simulation (dry, baseline never changed) (12113).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.pmi_uncertainty' FOR UPDATE;
  cur := public.pmo_pmi_uncertainty_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.pmi_uncertainty') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur @> p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_body -> 'enabled', 'default_iterations', coalesce((p_body ->> 'default_iterations')::int, 2000), 'max_iterations', coalesce((p_body ->> 'max_iterations')::int, 20000), 'max_drivers', coalesce((p_body ->> 'max_drivers')::int, 200), 'confidence_levels', coalesce(p_body -> 'confidence_levels', '[50,80,90]'::jsonb), 'default_confidence', coalesce((p_body ->> 'default_confidence')::int, 80), 'distribution', p_body ->> 'distribution', 'sensitivity_enabled', coalesce((p_body ->> 'sensitivity_enabled')::boolean, true), 'ask_context_enabled', coalesce((p_body ->> 'ask_context_enabled')::boolean, false), 'mobile_enabled', coalesce((p_body ->> 'mobile_enabled')::boolean, false), 'notify_on_breach', coalesce((p_body ->> 'notify_on_breach')::boolean, false)),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'pmo.pmi_uncertainty';
  PERFORM public.log_audit_write('pmo_pmi_uncertainty_update', 'setting', 'pmo.pmi_uncertainty', cur, p_body, btrim(p_reason));
  RETURN public.pmo_pmi_uncertainty_state();
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_pmi_uncertainty_cfg()', 'pmo_pmi_uncertainty_state()',
    'admin_set_pmo_pmi_uncertainty(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_pmi_uncertainty_state(),
      admin_set_pmo_pmi_uncertainty(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
