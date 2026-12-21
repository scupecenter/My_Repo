-- 11619_report_board_pack: board pack settings for the Report Center (P1 point 19;
-- assembly rules in reports/board-pack.rules.ts over the existing catalogue).
-- Mirror: db/sql/11619_report_board_pack.sql (byte-identical).
-- One versioned document, off by default. The pack is assembled at run time
-- from the existing ready reports under the caller's own grants; while
-- enabled is false it is neither offered in the library nor runnable.
-- RESET: configuration (KEEP).
SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('reports.board_pack',
  '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true}'::jsonb,
  'Board pack (migration 11619): assembled sections over the Report Center catalogue. Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_reports_board_pack ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_board_pack_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_board_pack_delete ON settings;
CREATE TRIGGER b_settings_reports_board_pack BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.board_pack') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_board_pack_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.board_pack' OR NEW.key = 'reports.board_pack') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_board_pack_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.board_pack') EXECUTE FUNCTION settings_guarded_keys();
CREATE OR REPLACE FUNCTION reports_board_pack_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true}'::jsonb
    || coalesce((SELECT value FROM public.settings WHERE key = 'reports.board_pack'), '{}'::jsonb) $$;
CREATE OR REPLACE FUNCTION reports_board_pack_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.board_pack';
  RETURN public.reports_board_pack_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'version', public.settings_etag('reports.board_pack'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION admin_set_reports_board_pack(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) <> 'object'
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_body -> 'require_decisions_section') <> 'boolean'
     OR jsonb_typeof(p_body -> 'require_exceptions_section') <> 'boolean'
     OR jsonb_typeof(p_body -> 'max_sections') <> 'number'
     OR (p_body ->> 'max_sections')::numeric <> trunc((p_body ->> 'max_sections')::numeric)
     OR (p_body ->> 'max_sections')::int NOT BETWEEN 1 AND 50 THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The board pack settings are enabled, max_sections (1 to 50) and the two required-section switches.');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.board_pack', public.reports_board_pack_cfg(), 'Board pack (11619).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.board_pack' FOR UPDATE;
  cur := public.reports_board_pack_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.board_pack') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur @> p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the board pack settings.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object(
      'enabled', p_body -> 'enabled', 'max_sections', (p_body ->> 'max_sections')::int,
      'require_decisions_section', p_body -> 'require_decisions_section',
      'require_exceptions_section', p_body -> 'require_exceptions_section'),
    updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'reports.board_pack';
  PERFORM public.log_audit_write('reports_board_pack_update', 'setting', 'reports.board_pack', cur, p_body, btrim(p_reason));
  RETURN public.reports_board_pack_state();
END $$;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['reports_board_pack_cfg()', 'reports_board_pack_state()',
    'admin_set_reports_board_pack(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_board_pack_state(),
      admin_set_reports_board_pack(jsonb,text,integer) TO pmis_app;
  END IF;
END $$;
