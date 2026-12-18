-- 10280_report_designer_settings_panel: the report layout designer as a settings panel (C1-5).
-- Mirror: db/sql/10280_report_designer_settings_panel.sql (kept byte-identical).
--
-- ADR 0016 section 7 rejects a drag-and-drop report designer. The replacement built here is a settings panel, not a
-- drag-and-drop canvas: every element is placed by numbered grid rows and columns (row 1..100, column 1..12, spans and
-- z-index), moved with up/down buttons and edited as a settings list, with a keyboard alternative for every arrangement.
-- No drag-and-drop is implemented anywhere in this migration, the API or the web panel.
--
--   * Setting reports.designer = {"version": 1, "enabled": false, "enabled_roles": [], "default_template": "executive-cover",
--     "templates": [...]}: the designer switch (OFF by default), the roles it is enabled for, and the ready-made canvas
--     templates. Changed only through admin_set_reports_designer (System Admin, reason, step-up, If-Match, audit).
--   * Table report_layout_designs: one layout per report (report_key: a saved-view id or register-<key>), owned by its author
--     (owner_id) or shared as the default (owner_id NULL, is_shared). Elements and the A4 print layout are JSON with the
--     design, versioned (version +1 on every save). KEEP in data_reset_plan (a design is the author's own layout, like a
--     saved view); changes are audit rows (report_layout_design_save / report_layout_design_delete).
--   * Functions report_layout_designs_json / report_layout_design_save / report_layout_design_delete (own design, or the shared default;
--     a shared design is written only by a System Admin) and reports_designer_json / admin_set_reports_designer.
--   * The shared A4 print layout (header, logo, table, footer) is the one ADR 0016 requires; the print layout of a
--     design is derived from its elements (page A4/A3/Letter, orientation, margins). Mobile shows the layout read-only.
SELECT set_config('app.region_ids', '*', true);

-- 1. the switch and the templates
INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.designer',
        '{"version": 1, "enabled": false, "enabled_roles": [], "default_template": "executive-cover", "templates": [{"key": "executive-cover", "name_en": "Executive cover", "name_ar": "غلاف تنفيذي", "elements": [{"kind": "header", "grid_row": 1, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}, {"kind": "logo", "grid_row": 1, "grid_col": 11, "col_span": 2, "row_span": 1, "z_index": 1, "src": ""}, {"kind": "table", "grid_row": 2, "grid_col": 1, "col_span": 12, "row_span": 6, "z_index": 0, "source": ""}, {"kind": "footer", "grid_row": 8, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}]}]}'::jsonb,
        'Report layout designer (10280): the settings-panel designer switch (off by default), the roles it is enabled for, the default template and the ready-made templates. Changed only through admin_set_reports_designer.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_designer ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_designer_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reports_designer_delete ON settings;
CREATE TRIGGER b_settings_reports_designer BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.designer') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_designer_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.designer' OR NEW.key = 'reports.designer') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reports_designer_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.designer') EXECUTE FUNCTION settings_guarded_keys();

-- 2. the designs
CREATE TABLE IF NOT EXISTS report_layout_designs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key text NOT NULL,
  owner_id uuid NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  elements jsonb NOT NULL DEFAULT '[]'::jsonb,
  print_layout jsonb NOT NULL DEFAULT '{"page": "A4", "orientation": "portrait", "margins_mm": 15}'::jsonb,
  is_shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS report_layout_designs_own_one ON report_layout_designs (report_key, owner_id) WHERE owner_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS report_layout_designs_shared_one ON report_layout_designs (report_key) WHERE owner_id IS NULL;
CREATE INDEX IF NOT EXISTS report_layout_designs_owner_idx ON report_layout_designs (owner_id);
ALTER TABLE report_layout_designs ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_layout_designs FORCE ROW LEVEL SECURITY;
ALTER TABLE report_layout_designs OWNER TO pmis_definer;
REVOKE ALL ON report_layout_designs FROM PUBLIC;
GRANT ALL ON report_layout_designs TO pmis_definer;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_layout_designs' AND policyname = 'report_layout_designs_door') THEN
    CREATE POLICY report_layout_designs_door ON report_layout_designs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. the settings read and the admin write (same shape as the notifications module switch, 4919)
CREATE OR REPLACE FUNCTION reports_designer_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.designer';
  RETURN coalesce(s.value, '{"version": 0, "enabled": false, "enabled_roles": [], "default_template": "executive-cover", "templates": []}'::jsonb)
    || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION admin_set_reports_designer(p_enabled boolean, p_roles jsonb, p_default_template text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; old jsonb; nw jsonb; k text;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'report designer: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_roles IS NULL OR jsonb_typeof(p_roles) <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled_roles', 'invalid', 'A list of role names.')));
  END IF;
  FOR k IN SELECT jsonb_array_elements_text(p_roles) LOOP
    IF char_length(btrim(k)) < 1 OR char_length(k) > 80 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled_roles', 'invalid', 'Role names of 1 to 80 characters.')));
    END IF;
  END LOOP;
  IF p_default_template IS NOT NULL AND (char_length(btrim(p_default_template)) < 1 OR char_length(p_default_template) > 80) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_template', 'invalid', 'A template key of 1 to 80 characters.')));
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.designer' FOR UPDATE;
  SELECT value INTO old FROM public.settings WHERE key = 'reports.designer';
  v := coalesce((old ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nw := jsonb_build_object('version', v + 1, 'enabled', p_enabled, 'enabled_roles', p_roles,
    'default_template', coalesce(p_default_template, old ->> 'default_template', 'executive-cover'),
    'templates', coalesce(old -> 'templates', '[]'::jsonb));
  UPDATE public.settings SET value = nw, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.designer';
  PERFORM public.log_audit_write('reports_designer_update', 'setting', 'reports.designer', old, nw, btrim(p_reason));
  RETURN public.reports_designer_json();
END $$;

-- 4. element validation: a settings list, never a drag-and-drop canvas. Placement is by numbered grid rows and
-- columns with spans and a z-index; every arrangement has a keyboard alternative (up/down in the panel).
CREATE OR REPLACE FUNCTION report_layout_design_normalize(p_elements jsonb, p_print_layout jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE el jsonb; out jsonb := '[]'::jsonb; i int := 0; kind text; lay jsonb;
BEGIN
  IF p_elements IS NULL OR jsonb_typeof(p_elements) <> 'array' THEN
    RAISE EXCEPTION 'report design: elements must be a list' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_array_length(p_elements) > 200 THEN
    RAISE EXCEPTION 'report design: at most 200 elements' USING ERRCODE = 'check_violation';
  END IF;
  FOR el IN SELECT * FROM jsonb_array_elements(p_elements) LOOP
    i := i + 1;
    IF jsonb_typeof(el) <> 'object' THEN RAISE EXCEPTION 'report design: element % is not an object', i USING ERRCODE = 'check_violation'; END IF;
    kind := el ->> 'kind';
    IF kind IS NULL OR kind NOT IN ('text', 'image', 'table', 'chart', 'header', 'logo', 'footer') THEN
      RAISE EXCEPTION 'report design: element % has an unknown kind', i USING ERRCODE = 'check_violation';
    END IF;
    IF (el ->> 'grid_row') IS NOT NULL AND ((el ->> 'grid_row') !~ '^[0-9]+$' OR (el ->> 'grid_row')::int < 1 OR (el ->> 'grid_row')::int > 100) THEN
      RAISE EXCEPTION 'report design: element % grid_row is 1 to 100', i USING ERRCODE = 'check_violation';
    END IF;
    IF (el ->> 'grid_col') IS NOT NULL AND ((el ->> 'grid_col') !~ '^[0-9]+$' OR (el ->> 'grid_col')::int < 1 OR (el ->> 'grid_col')::int > 12) THEN
      RAISE EXCEPTION 'report design: element % grid_col is 1 to 12', i USING ERRCODE = 'check_violation';
    END IF;
    IF (el ->> 'col_span') IS NOT NULL AND ((el ->> 'col_span') !~ '^[0-9]+$' OR (el ->> 'col_span')::int < 1 OR (el ->> 'col_span')::int > 12) THEN
      RAISE EXCEPTION 'report design: element % col_span is 1 to 12', i USING ERRCODE = 'check_violation';
    END IF;
    IF (el ->> 'row_span') IS NOT NULL AND ((el ->> 'row_span') !~ '^[0-9]+$' OR (el ->> 'row_span')::int < 1 OR (el ->> 'row_span')::int > 12) THEN
      RAISE EXCEPTION 'report design: element % row_span is 1 to 12', i USING ERRCODE = 'check_violation';
    END IF;
    IF (el ->> 'z_index') IS NOT NULL AND ((el ->> 'z_index') !~ '^[0-9]+$' OR (el ->> 'z_index')::int < 0 OR (el ->> 'z_index')::int > 100) THEN
      RAISE EXCEPTION 'report design: element % z_index is 0 to 100', i USING ERRCODE = 'check_violation';
    END IF;
    IF kind IN ('text', 'header', 'footer') AND char_length(coalesce(el ->> 'text', '')) > 4000 THEN
      RAISE EXCEPTION 'report design: element % text is at most 4000 characters', i USING ERRCODE = 'check_violation';
    END IF;
    IF kind IN ('image', 'logo') AND char_length(coalesce(el ->> 'src', '')) > 500 THEN
      RAISE EXCEPTION 'report design: element % image reference is at most 500 characters', i USING ERRCODE = 'check_violation';
    END IF;
    IF kind IN ('table', 'chart') AND char_length(coalesce(el ->> 'source', '')) > 120 THEN
      RAISE EXCEPTION 'report design: element % source is at most 120 characters', i USING ERRCODE = 'check_violation';
    END IF;
    out := out || jsonb_build_array(jsonb_build_object('kind', kind,
      'grid_row', coalesce((el ->> 'grid_row')::int, i), 'grid_col', coalesce((el ->> 'grid_col')::int, 1),
      'col_span', coalesce((el ->> 'col_span')::int, 12), 'row_span', coalesce((el ->> 'row_span')::int, 1),
      'z_index', coalesce((el ->> 'z_index')::int, 0),
      'text', left(coalesce(el ->> 'text', ''), 4000), 'src', left(coalesce(el ->> 'src', ''), 500),
      'source', left(coalesce(el ->> 'source', ''), 120)));
  END LOOP;
  lay := coalesce(p_print_layout, '{}'::jsonb);
  IF jsonb_typeof(lay) <> 'object' THEN RAISE EXCEPTION 'report design: print_layout must be an object' USING ERRCODE = 'check_violation'; END IF;
  IF (lay ->> 'page') IS NOT NULL AND (lay ->> 'page') NOT IN ('A4', 'A3', 'Letter') THEN
    RAISE EXCEPTION 'report design: print page is A4, A3 or Letter' USING ERRCODE = 'check_violation';
  END IF;
  IF (lay ->> 'orientation') IS NOT NULL AND (lay ->> 'orientation') NOT IN ('portrait', 'landscape') THEN
    RAISE EXCEPTION 'report design: print orientation is portrait or landscape' USING ERRCODE = 'check_violation';
  END IF;
  IF (lay ->> 'margins_mm') IS NOT NULL AND ((lay ->> 'margins_mm') !~ '^[0-9]+$' OR (lay ->> 'margins_mm')::int < 0 OR (lay ->> 'margins_mm')::int > 50) THEN
    RAISE EXCEPTION 'report design: print margins are 0 to 50 mm' USING ERRCODE = 'check_violation';
  END IF;
  RETURN jsonb_build_object('elements', out, 'print_layout', jsonb_build_object(
    'page', coalesce(lay ->> 'page', 'A4'), 'orientation', coalesce(lay ->> 'orientation', 'portrait'),
    'margins_mm', coalesce((lay ->> 'margins_mm')::int, 15)));
END $$;

-- 5. read: the shared default and the caller's own design for one report, plus the designer settings
CREATE OR REPLACE FUNCTION report_layout_designs_json(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key of 1 to 120 characters.')));
  END IF;
  RETURN jsonb_build_object('report_key', p_report_key, 'designer', public.reports_designer_json(),
    'shared', (SELECT jsonb_build_object('id', id, 'version', version, 'elements', elements, 'print_layout', print_layout, 'updated_at', updated_at)
              FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id IS NULL),
    'mine', (SELECT jsonb_build_object('id', id, 'version', version, 'elements', elements, 'print_layout', print_layout, 'updated_at', updated_at)
            FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id = me));
END $$;

-- 6. save: the caller's own design, or the shared default (System Admin only). Version +1 on every save.
CREATE OR REPLACE FUNCTION report_layout_design_save(p_report_key text, p_elements jsonb, p_print_layout jsonb, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); norm jsonb; old jsonb; nw public.report_layout_designs%ROWTYPE; is_shared boolean := coalesce(p_shared, false);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(p_report_key) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/report_key', 'invalid', 'A report key of 1 to 120 characters.')));
  END IF;
  IF is_shared AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report design: the shared default is written by a System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  norm := public.report_layout_design_normalize(p_elements, p_print_layout);
  SELECT * INTO nw FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id IS NOT DISTINCT FROM (CASE WHEN is_shared THEN NULL ELSE me END) FOR UPDATE;
  IF nw.id IS NULL THEN
    INSERT INTO public.report_layout_designs (report_key, owner_id, version, elements, print_layout, is_shared)
    VALUES (p_report_key, CASE WHEN is_shared THEN NULL ELSE me END, 1, norm -> 'elements', norm -> 'print_layout', is_shared)
    RETURNING * INTO nw;
    old := NULL;
  ELSE
    old := jsonb_build_object('version', nw.version, 'elements', nw.elements, 'print_layout', nw.print_layout);
    UPDATE public.report_layout_designs SET version = nw.version + 1, elements = norm -> 'elements',
      print_layout = norm -> 'print_layout', updated_at = clock_timestamp() WHERE id = nw.id RETURNING * INTO nw;
  END IF;
  PERFORM public.log_audit_write('report_layout_design_save', 'report_layout_design', nw.id::text, old,
    jsonb_build_object('report_key', p_report_key, 'version', nw.version, 'shared', is_shared), NULL);
  RETURN jsonb_build_object('id', nw.id, 'report_key', p_report_key, 'version', nw.version,
    'elements', nw.elements, 'print_layout', nw.print_layout, 'shared', is_shared, 'updated_at', nw.updated_at);
END $$;

-- 7. delete: the caller's own design, or the shared default (System Admin only)
CREATE OR REPLACE FUNCTION report_layout_design_delete(p_report_key text, p_shared boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old public.report_layout_designs%ROWTYPE; is_shared boolean := coalesce(p_shared, false);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF is_shared AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report design: the shared default is deleted by a System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO old FROM public.report_layout_designs WHERE report_key = p_report_key AND owner_id IS NOT DISTINCT FROM (CASE WHEN is_shared THEN NULL ELSE me END) FOR UPDATE;
  IF old.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.report_layout_designs WHERE id = old.id;
  PERFORM public.log_audit_write('report_layout_design_delete', 'report_layout_design', old.id::text,
    jsonb_build_object('report_key', p_report_key, 'version', old.version, 'shared', is_shared), NULL, NULL);
  RETURN public.report_layout_designs_json(p_report_key);
END $$;

-- 8. the design is the author's own layout: KEEP in the data-reset plan, like a saved view
DO $$
DECLARE def text; n text := '''settings'', ''nav_item_catalogue''';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_layout_designs' IN def) = 0 THEN
    IF position(n IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the settings row was not found'; END IF;
    EXECUTE replace(def, n, n || ', ''report_layout_designs''');
  END IF;
END $$;

-- 9. grants: the functions are the only way in (the table is closed to every other role)
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reports_designer_json()', 'admin_set_reports_designer(boolean,jsonb,text,text,integer)',
    'report_layout_design_normalize(jsonb,jsonb)', 'report_layout_designs_json(text)', 'report_layout_design_save(text,jsonb,jsonb,boolean)',
    'report_layout_design_delete(text,boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reports_designer_json(), admin_set_reports_designer(boolean, jsonb, text, text, integer),
      report_layout_designs_json(text), report_layout_design_save(text, jsonb, jsonb, boolean), report_layout_design_delete(text, boolean) TO pmis_app;
  END IF;
END $$;

-- 10. the central settings registry declaration (9639): reports.designer declared once with its seed
-- default, global scope, owner door, screen, editor labels, audit policy and consumers, so the
-- completeness check stays empty. No default changes; an admin-set value is never touched.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.designer', 'reports', 'object', '{"version": 1, "enabled": false, "enabled_roles": [], "default_template": "executive-cover", "templates": [{"key": "executive-cover", "name_en": "Executive cover", "name_ar": "غلاف تنفيذي", "elements": [{"kind": "header", "grid_row": 1, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}, {"kind": "logo", "grid_row": 1, "grid_col": 11, "col_span": 2, "row_span": 1, "z_index": 1, "src": ""}, {"kind": "table", "grid_row": 2, "grid_col": 1, "col_span": 12, "row_span": 6, "z_index": 0, "source": ""}, {"kind": "footer", "grid_row": 8, "grid_col": 1, "col_span": 12, "row_span": 1, "z_index": 0, "text": ""}]}]}'::jsonb, 'admin_set_reports_designer', '/reports/designer', 'Report layout designer (10280): the settings-panel designer switch (off by default), the roles it is enabled for, the default template and the ready-made templates. Changed only through admin_set_reports_designer.',
   'report designer settings panel (10280): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","enabled_roles","default_template","templates"]}'::jsonb, '{"control":"json","section":"data/report-designer","label_en":"Report layout designer","label_ar":"مصمم تخطيط التقارير","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/designer","en":"Report designer settings panel","ar":"لوحة إعدادات مصمم التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- 11. the reset owner reads and marks the KEEP table (0152 pattern), so a real reset is not refused.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.report_layout_designs TO pmis_reset_owner;
  END IF;
END $$;
