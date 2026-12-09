-- 0876: Admin default for the comfort switches. The small display features (copy link, skip link, row keys and peek card, table sort and pin options,
-- view folders, remembered scroll position) are switched on or off by each person "On this device". This adds the default an admin sets for everyone; a person who has chosen for their own device keeps their choice.
--
-- WHAT THIS ADDS. A guarded setting ui.comfort_defaults = {"copy_link": true, "skip_link": true, "peek_keys": true, "filter_folders": true, "table_options": true, "chart_png": true, "totals_row": true, "remember_scroll": true} (like 0829).
--   1. comfort_defaults_value(): the stored value made safe (a missing or wrong key reads as on).
--   2. comfort_defaults_state(): the read door (values, version, can_edit, updated_by, updated_at). Every signed-in user reads it, so the screens can apply it.
--   3. admin_set_comfort_defaults(p_values, p_reason, p_version): System Admin only, reason of 3+ characters, If-Match, known keys with true or false only,
--      one audit row comfort_defaults_update with before and after. The step-up is enforced by the API (PUT /settings/comfort-defaults).
-- No table, no permission change, no data. Additive. Everything is on by default, so nothing changes until an admin switches something off.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('ui.comfort_defaults', '{"copy_link": true, "skip_link": true, "peek_keys": true, "filter_folders": true, "table_options": true, "chart_png": true, "totals_row": true, "remember_scroll": true}'::jsonb,
        '0876: admin default of the comfort switches. Changed only through admin_set_comfort_defaults.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_comfort_defaults ON settings;
DROP TRIGGER IF EXISTS b_settings_comfort_defaults_update ON settings;
DROP TRIGGER IF EXISTS b_settings_comfort_defaults_delete ON settings;
CREATE TRIGGER b_settings_comfort_defaults BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'ui.comfort_defaults') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_comfort_defaults_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.comfort_defaults' OR NEW.key = 'ui.comfort_defaults') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_comfort_defaults_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'ui.comfort_defaults') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION comfort_defaults_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; k text; o jsonb := '{}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.comfort_defaults';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  FOREACH k IN ARRAY ARRAY['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'chart_png', 'totals_row', 'remember_scroll'] LOOP
    o := o || jsonb_build_object(k, coalesce(NOT (jsonb_typeof(v -> k) = 'boolean' AND (v ->> k)::boolean = false), true));
  END LOOP;
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION comfort_defaults_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'ui.comfort_defaults';
  RETURN jsonb_build_object('values', public.comfort_defaults_value()) || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('ui.comfort_defaults'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_comfort_defaults(p_values jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the comfort defaults.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' THEN PERFORM public.wfe_err1('/values', 'required', 'Send the switches as an object.'); END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    IF k NOT IN ('copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'chart_png', 'totals_row', 'remember_scroll') THEN PERFORM public.wfe_err1('/values/' || k, 'unknown_field', 'This switch does not exist.'); END IF;
    IF jsonb_typeof(p_values -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/values/' || k, 'invalid', 'Use true or false.'); END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.comfort_defaults', '{"copy_link": true, "skip_link": true, "peek_keys": true, "filter_folders": true, "table_options": true, "chart_png": true, "totals_row": true, "remember_scroll": true}'::jsonb,
          '0876: admin default of the comfort switches. Changed only through admin_set_comfort_defaults.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.comfort_defaults' FOR UPDATE;
  cur := public.comfort_defaults_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.comfort_defaults_value();
  clean := before || p_values;
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the defaults in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ui.comfort_defaults';
  res := public.comfort_defaults_state();
  PERFORM public.log_audit_write('comfort_defaults_update', 'setting', 'ui.comfort_defaults', before, clean, btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['comfort_defaults_value()', 'comfort_defaults_state()', 'admin_set_comfort_defaults(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION comfort_defaults_state(), admin_set_comfort_defaults(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('comfort_defaults_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'ui.comfort_defaults', 'read', 'comfort_defaults_state', 'write', 'admin_set_comfort_defaults', 'audit', jsonb_build_array('comfort_defaults_update')),
        'Comfort switches: admin default, a person''s own device choice still wins (migration 0876).');
