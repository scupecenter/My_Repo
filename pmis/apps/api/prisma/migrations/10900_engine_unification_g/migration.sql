-- 10900 (engine unification G, 2026-12-12): the settings of the three unified engines — import, export/print and
-- templates/forms. Additive: one guarded setting and two doors; no table, column, permission, role or stored row
-- changes, and no existing importer, export or form changes behaviour.
-- Mirror: db/sql/10900_engine_unification_g.sql (kept identical to this file).
--
-- WHAT. One import runner with profiles and a staging contract, one export door with a kind registry (print/PDF
-- kinds render through PdfService inside their handler), and one template/form engine (registry, placeholder
-- grammar, renderer, sanitizer, field-definition model). The setting `engines` holds the complete switches:
-- import (enabled, paste row cap, inbox alignment), export (door enabled, notify on done, retention days) and
-- templates (enabled, render preview, HTML sanitizer). Defaults keep every engine on, exactly as the migrated
-- consumers behave today; turning export off refuses new door starts only — per-feature routes, finished-job
-- downloads and the disable_export lock keep their own rules. Nothing activates by itself beyond the additive door.
-- DOOR. Changes only through admin_set_engines_settings (System Admin, reason, version, audit
-- engines_settings_update), like imports.duplicate_rows (0432); the key is guarded by trigger. The read
-- engines_settings_json() returns effective values with version and can_edit for any signed-in user, because the
-- export door and the render preview read it inside the caller's request.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('engines',
        '{"import": {"enabled": true, "paste_max_rows": 5000, "inbox_enabled": true}, "export": {"enabled": true, "notify_on_done": true, "retention_days": 7}, "templates": {"enabled": true, "render_preview": true, "sanitize_html": true}}'::jsonb,
        '10900: the unified engines (import, export/print, templates/forms): switches, paste row cap, notify on done, retention days, render preview and the HTML sanitizer.',
        now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION engines_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'engines';
  RETURN '{"import": {"enabled": true, "paste_max_rows": 5000, "inbox_enabled": true}, "export": {"enabled": true, "notify_on_done": true, "retention_days": 7}, "templates": {"enabled": true, "render_preview": true, "sanitize_html": true}}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION engines_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'engines';
  RETURN public.engines_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('engines'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_engines_settings(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) k WHERE k NOT IN ('import', 'export', 'templates'))
     OR jsonb_typeof(p_value -> 'import') <> 'object' OR jsonb_typeof(p_value -> 'export') <> 'object'
     OR jsonb_typeof(p_value -> 'templates') <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown or missing engine settings.')));
  END IF;
  IF jsonb_typeof(p_value -> 'import' -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'import' -> 'inbox_enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'export' -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'export' -> 'notify_on_done') <> 'boolean'
     OR jsonb_typeof(p_value -> 'templates' -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'templates' -> 'render_preview') <> 'boolean'
     OR jsonb_typeof(p_value -> 'templates' -> 'sanitize_html') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The switches must be true or false.')));
  END IF;
  IF (p_value -> 'import' ->> 'paste_max_rows') !~ '^[0-9]+$'
     OR (p_value -> 'import' ->> 'paste_max_rows')::integer NOT BETWEEN 1 AND 50000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/import/paste_max_rows', 'invalid', 'Between 1 and 50000.')));
  END IF;
  IF (p_value -> 'export' ->> 'retention_days') !~ '^[0-9]+$'
     OR (p_value -> 'export' ->> 'retention_days')::integer NOT BETWEEN 1 AND 90 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/export/retention_days', 'invalid', 'Between 1 and 90.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('engines', public.engines_cfg(), '10900: the unified engines settings.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'engines' FOR UPDATE;
  cur := public.engines_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'engines';
  res := public.engines_settings_json();
  PERFORM public.log_audit_write('engines_settings_update', 'setting', 'engines', cur, res, btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_engines ON settings;
DROP TRIGGER IF EXISTS b_settings_engines_update ON settings;
DROP TRIGGER IF EXISTS b_settings_engines_delete ON settings;
CREATE TRIGGER b_settings_engines BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'engines') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_engines_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'engines' OR NEW.key = 'engines') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_engines_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'engines') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['engines_cfg()', 'engines_settings_json()', 'admin_set_engines_settings(jsonb, text, integer)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
