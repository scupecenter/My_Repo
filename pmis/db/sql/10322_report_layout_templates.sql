-- 10322_report_layout_templates: C1-15 layout additions for the Report Center
-- (combined proposal v2, wave 0; depends on R1-4 for the layout settings panel).
--
-- Items: layout templates (narrow table / cards / chart); print preview
-- before saving a layout.
--
-- Contracts honoured (group-1 report-center research):
--   * Layouts are settings-panel edits, never drag-and-drop (ADR 0016 §7):
--     a template is a named JSON definition applied by one click and then
--     customised; a custom layout can be saved as a template (personal or
--     shared). No free-position canvas is built here.
--   * Every template has an A4 print counterpart; the print preview renders
--     through the same A4 layout the PDF export uses (header/logo, footer,
--     page numbers) so the preview never drifts from the printed page.
--     Preview is read-only: nothing is written before save.
--   * The per-report default template lives in report_layout_choices; the
--     three built-in templates (narrow table, cards, chart) are seeded as
--     shared system templates.
--   * Settings live in reports.config when R1-2 lands; until then this key
--     (reports.layouts) carries the same section, and the read door prefers
--     reports.config -> 'layouts' when present.
-- Additive: one settings key, two tables, eight functions. No table is
-- dropped, no existing row is changed.
-- Mirror: db/sql/10322_report_layout_templates.sql (kept identical).

-- The reports.manage_templates action is new: extend the PermissionAction enum so the
-- doors below (and app_actor_is_admin) can check it. Guarded: a second run
-- is a no-op. (PG 12+: ADD VALUE runs in the migration transaction; the
-- value is only used by the doors at call time, after the commit.)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'PermissionAction' AND e.enumlabel = 'manage_templates') THEN
    ALTER TYPE "PermissionAction" ADD VALUE 'manage_templates';
  END IF;
END $$;

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('reports.layouts',
        '{"shared_templates_enabled": true, "default_template": "narrow_table", "print_simplified": false, "print_rows_limit": 500}'::jsonb,
        'C1-15 (10322): report layout templates and print preview. Changed only through admin_set_report_layouts; merged into reports.config (layouts) when R1-2 lands.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_report_layouts ON settings;
DROP TRIGGER IF EXISTS b_settings_report_layouts_update ON settings;
DROP TRIGGER IF EXISTS b_settings_report_layouts_delete ON settings;
CREATE TRIGGER b_settings_report_layouts BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'reports.layouts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_layouts_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.layouts' OR NEW.key = 'reports.layouts') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_report_layouts_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'reports.layouts') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION report_layouts_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"shared_templates_enabled": true, "default_template": "narrow_table", "print_simplified": false, "print_rows_limit": 500}'::jsonb;
  bad text; out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The layout settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('shared_templates_enabled', 'default_template', 'print_simplified', 'print_rows_limit');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'shared_templates_enabled') = 'boolean' THEN out := out || jsonb_build_object('shared_templates_enabled', p -> 'shared_templates_enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/shared_templates_enabled', 'invalid', 'shared_templates_enabled is true or false.');
  ELSE out := out || jsonb_build_object('shared_templates_enabled', d -> 'shared_templates_enabled'); END IF;
  IF jsonb_typeof(p -> 'print_simplified') = 'boolean' THEN out := out || jsonb_build_object('print_simplified', p -> 'print_simplified');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/print_simplified', 'invalid', 'print_simplified is true or false.');
  ELSE out := out || jsonb_build_object('print_simplified', d -> 'print_simplified'); END IF;
  IF (p ->> 'default_template') IN ('narrow_table', 'cards', 'chart') THEN out := out || jsonb_build_object('default_template', p ->> 'default_template');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/default_template', 'invalid', 'default_template is narrow_table, cards or chart.');
  ELSE out := out || jsonb_build_object('default_template', d -> 'default_template'); END IF;
  IF jsonb_typeof(p -> 'print_rows_limit') = 'number' AND (p ->> 'print_rows_limit')::numeric = trunc((p ->> 'print_rows_limit')::numeric) AND (p ->> 'print_rows_limit')::numeric BETWEEN 10 AND 5000 THEN
    out := out || jsonb_build_object('print_rows_limit', (p ->> 'print_rows_limit')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/print_rows_limit', 'invalid', 'print_rows_limit is a whole number from 10 to 5000.');
  ELSE out := out || jsonb_build_object('print_rows_limit', d -> 'print_rows_limit'); END IF;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION report_layouts_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.report_layouts_normalize(
    coalesce((SELECT value -> 'layouts' FROM public.settings WHERE key = 'reports.config'),
             (SELECT value FROM public.settings WHERE key = 'reports.layouts')), false)
$$;

CREATE OR REPLACE FUNCTION report_layouts_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'reports.layouts';
  RETURN public.report_layouts_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('reports.layouts'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_report_layouts(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.report_layouts_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('reports.layouts', public.report_layouts_normalize(NULL, false), 'C1-15 (10322): report layout templates and print preview.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'reports.layouts' FOR UPDATE;
  cur := public.report_layouts_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('reports.layouts') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the layout settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'reports.layouts';
  res := public.report_layouts_state();
  PERFORM public.log_audit_write('report_layouts_update', 'setting', 'reports.layouts', cur, public.report_layouts_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- Named layout templates. The three built-ins are seeded below as shared
-- system templates (owner NULL). Personal templates belong to one user;
-- shared templates are managed by reports.manage_templates (or a System
-- Admin). Templates are archived, never deleted, so a report that uses one
-- keeps rendering.
CREATE TABLE IF NOT EXISTS report_layout_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key         text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{1,60}$'),
  name_en     text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar     text NOT NULL CHECK (char_length(btrim(name_ar)) BETWEEN 1 AND 120),
  kind        text NOT NULL CHECK (kind IN ('narrow_table', 'cards', 'chart')),
  definition  jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object' AND length(definition::text) <= 16000),
  scope       text NOT NULL CHECK (scope IN ('personal', 'shared')),
  owner_id    uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  is_default  boolean NOT NULL DEFAULT false,
  version     integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_layout_templates_kind ON report_layout_templates (kind) WHERE NOT archived;

-- The template a report uses, with per-report overrides (column order and
-- widths). One row per report; applying a template replaces the row.
CREATE TABLE IF NOT EXISTS report_layout_choices (
  report_key    text PRIMARY KEY CHECK (char_length(btrim(report_key)) BETWEEN 1 AND 120),
  template_key  text NOT NULL REFERENCES report_layout_templates(key) ON UPDATE CASCADE ON DELETE RESTRICT,
  overrides     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(overrides) = 'object' AND length(overrides::text) <= 16000),
  updated_by    uuid REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE report_layout_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_layout_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE report_layout_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_layout_choices FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON report_layout_templates;
CREATE POLICY rls_select ON report_layout_templates FOR SELECT USING (app_is_seeding() OR scope = 'shared' OR owner_id = app_actor());
DROP POLICY IF EXISTS rls_select ON report_layout_choices;
CREATE POLICY rls_select ON report_layout_choices FOR SELECT USING (app_is_seeding() OR app_actor() IS NOT NULL);
DROP POLICY IF EXISTS rls_seed_write ON report_layout_templates;
CREATE POLICY rls_seed_write ON report_layout_templates FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON report_layout_choices;
CREATE POLICY rls_seed_write ON report_layout_choices FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

COMMENT ON TABLE report_layout_templates IS 'C1-15 (10322): named report layout templates (narrow table / cards / chart), personal or shared. Archived, never deleted.';
COMMENT ON TABLE report_layout_choices IS 'C1-15 (10322): the layout template each report uses, with per-report overrides.';

-- The definition shape, checked so a bad template is a 422: a kind, a
-- density, whether the totals row shows, and a print counterpart (A4,
-- orientation, simplified or same-as-screen).
CREATE OR REPLACE FUNCTION report_layout_template_ok(p_kind text, p_definition jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT p_definition IS NOT NULL AND jsonb_typeof(p_definition) = 'object'
    AND (p_definition ->> 'density') IN ('compact', 'comfortable')
    AND jsonb_typeof(p_definition -> 'show_totals') = 'boolean'
    AND jsonb_typeof(p_definition -> 'print') = 'object'
    AND (p_definition -> 'print' ->> 'page_size') = 'A4'
    AND (p_definition -> 'print' ->> 'orientation') IN ('portrait', 'landscape')
    AND (p_kind = 'chart' OR (p_definition ->> 'card_fields') IS NULL OR jsonb_typeof(p_definition -> 'card_fields') = 'array')
$$;

INSERT INTO report_layout_templates (key, name_en, name_ar, kind, definition, scope, owner_id, is_default)
VALUES
  ('narrow_table', 'Narrow table', 'جدول ضيق', 'narrow_table',
   '{"density": "compact", "show_totals": true, "print": {"page_size": "A4", "orientation": "portrait", "simplified": false}}'::jsonb, 'shared', NULL, true),
  ('cards', 'Cards', 'بطاقات', 'cards',
   '{"density": "comfortable", "show_totals": false, "card_fields": ["name", "status"], "print": {"page_size": "A4", "orientation": "portrait", "simplified": false}}'::jsonb, 'shared', NULL, false),
  ('chart', 'Chart', 'رسم بياني', 'chart',
   '{"density": "comfortable", "show_totals": true, "chart": {"type": "bar"}, "print": {"page_size": "A4", "orientation": "landscape", "simplified": false}}'::jsonb, 'shared', NULL, false)
ON CONFLICT (key) DO NOTHING;

-- List the templates the caller may use: shared ones, the caller's own
-- personal ones, and the built-ins. Archived ones only on request.
CREATE OR REPLACE FUNCTION report_layout_templates_json(p_include_archived boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('key', t.key, 'name_en', t.name_en, 'name_ar', t.name_ar,
      'kind', t.kind, 'definition', t.definition, 'scope', t.scope, 'is_default', t.is_default,
      'version', t.version, 'archived', t.archived) ORDER BY t.is_default DESC, t.key)
    FROM report_layout_templates t
    WHERE (p_include_archived OR NOT t.archived) AND (t.scope = 'shared' OR t.owner_id = me)), '[]'::jsonb);
END $$;

-- Save (create or update) a template. Shared scope needs
-- reports.manage_templates (or a System Admin); personal scope belongs to
-- the caller. A new version is minted on every save; editing a template
-- never changes the reports that already use it until they re-apply it.
CREATE OR REPLACE FUNCTION report_layout_template_save(p_key text, p_name_en text, p_name_ar text, p_kind text, p_definition jsonb, p_scope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb; is_sys boolean;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_]{1,60}$' THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_kind NOT IN ('narrow_table', 'cards', 'chart') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_scope NOT IN ('personal', 'shared') THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF NOT public.report_layout_template_ok(p_kind, p_definition) THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF p_scope = 'shared' AND NOT (public.app_actor_is_admin('reports', 'manage_templates') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report layout: reports.manage_templates required for shared templates' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT to_jsonb(t) INTO old FROM report_layout_templates t WHERE t.key = p_key;
  IF old IS NOT NULL THEN
    is_sys := (old ->> 'owner_id') IS NULL;
    IF is_sys AND NOT public.app_actor_is_system_admin() THEN
      RAISE EXCEPTION 'report layout: only a System Admin edits a built-in template' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT is_sys AND (old ->> 'owner_id')::uuid <> me AND (old ->> 'scope') = 'personal' AND NOT public.app_actor_is_system_admin() THEN
      RAISE EXCEPTION 'report layout: only the owner edits a personal template' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT is_sys AND (old ->> 'scope') = 'shared' AND NOT (public.app_actor_is_admin('reports', 'manage_templates') OR public.app_actor_is_system_admin()) THEN
      RAISE EXCEPTION 'report layout: reports.manage_templates required for shared templates' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  INSERT INTO report_layout_templates (key, name_en, name_ar, kind, definition, scope, owner_id, updated_at)
  VALUES (p_key, btrim(p_name_en), btrim(p_name_ar), p_kind, p_definition, p_scope,
    CASE WHEN p_scope = 'personal' THEN me ELSE NULL END, now())
  ON CONFLICT (key) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, kind = EXCLUDED.kind,
    definition = EXCLUDED.definition, scope = EXCLUDED.scope, version = report_layout_templates.version + 1, updated_at = now();
  PERFORM public.log_audit_write('report_layout_template_update', 'report_layout_template', p_key, old,
    (SELECT to_jsonb(t) FROM report_layout_templates t WHERE t.key = p_key), btrim(p_reason));
  RETURN (SELECT jsonb_build_object('key', t.key, 'name_en', t.name_en, 'name_ar', t.name_ar, 'kind', t.kind,
    'definition', t.definition, 'scope', t.scope, 'version', t.version, 'archived', t.archived)
    FROM report_layout_templates t WHERE t.key = p_key);
END $$;

-- Archive a template instead of deleting it (reports that use it keep rendering).
CREATE OR REPLACE FUNCTION report_layout_template_archive(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT to_jsonb(t) INTO old FROM report_layout_templates t WHERE t.key = p_key;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF (old ->> 'owner_id') IS NOT NULL AND (old ->> 'owner_id')::uuid <> me AND NOT (public.app_actor_is_admin('reports', 'manage_templates') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report layout: only the owner or a template manager archives a template' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE report_layout_templates SET archived = true, updated_at = now() WHERE key = p_key;
  PERFORM public.log_audit_write('report_layout_template_archive', 'report_layout_template', p_key, old,
    (SELECT to_jsonb(t) FROM report_layout_templates t WHERE t.key = p_key), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'archived', true);
END $$;

-- Apply a template to a report (one click, then customise). The choice is
-- the report's default template from here on; the template itself is
-- untouched. Editors only (reports.edit or a System Admin).
CREATE OR REPLACE FUNCTION report_layout_apply(p_report_key text, p_template_key text, p_overrides jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb; tpl report_layout_templates%ROWTYPE;
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('unauthenticated'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_report_key IS NULL OR char_length(btrim(p_report_key)) < 1 OR char_length(btrim(p_report_key)) > 120 THEN PERFORM public.wf_err('validation_failed'); END IF;
  IF NOT (public.app_actor_is_admin('reports', 'edit') OR public.app_actor_is_system_admin()) THEN
    RAISE EXCEPTION 'report layout: reports.edit required to apply a template' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO tpl FROM report_layout_templates WHERE key = p_template_key;
  IF NOT FOUND OR tpl.archived THEN PERFORM public.wf_err('not_found'); END IF;
  IF tpl.scope = 'personal' AND tpl.owner_id <> me AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'report layout: a personal template belongs to its owner' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT to_jsonb(c) INTO old FROM report_layout_choices c WHERE c.report_key = btrim(p_report_key);
  INSERT INTO report_layout_choices (report_key, template_key, overrides, updated_by, updated_at)
  VALUES (btrim(p_report_key), p_template_key, coalesce(p_overrides, '{}'::jsonb), me, now())
  ON CONFLICT (report_key) DO UPDATE SET template_key = EXCLUDED.template_key, overrides = EXCLUDED.overrides,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('report_layout_apply', 'report_layout_choice', btrim(p_report_key), old,
    (SELECT to_jsonb(c) FROM report_layout_choices c WHERE c.report_key = btrim(p_report_key)), btrim(p_reason));
  RETURN public.report_layout_choice_get(p_report_key);
END $$;

-- The layout a report uses: its chosen template (or the configured default)
-- with the template definition and the per-report overrides resolved.
CREATE OR REPLACE FUNCTION report_layout_choice_get(p_report_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.report_layouts_cfg(); ch report_layout_choices%ROWTYPE; tpl report_layout_templates%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO ch FROM report_layout_choices WHERE report_key = btrim(p_report_key);
  IF FOUND THEN
    SELECT * INTO tpl FROM report_layout_templates WHERE key = ch.template_key;
    RETURN jsonb_build_object('report_key', btrim(p_report_key), 'template_key', ch.template_key,
      'template', CASE WHEN tpl.key IS NULL THEN NULL ELSE jsonb_build_object('key', tpl.key, 'name_en', tpl.name_en,
        'name_ar', tpl.name_ar, 'kind', tpl.kind, 'definition', tpl.definition, 'scope', tpl.scope) END,
      'overrides', ch.overrides, 'updated_at', ch.updated_at);
  END IF;
  SELECT * INTO tpl FROM report_layout_templates WHERE key = (cfg ->> 'default_template') AND NOT archived;
  RETURN jsonb_build_object('report_key', btrim(p_report_key), 'template_key', tpl.key,
    'template', CASE WHEN tpl.key IS NULL THEN NULL ELSE jsonb_build_object('key', tpl.key, 'name_en', tpl.name_en,
      'name_ar', tpl.name_ar, 'kind', tpl.kind, 'definition', tpl.definition, 'scope', tpl.scope) END,
    'overrides', '{}'::jsonb, 'updated_at', NULL);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'report_layouts_normalize(jsonb,boolean)', 'report_layouts_cfg()', 'report_layouts_state()',
    'admin_set_report_layouts(jsonb,text,integer)',
    'report_layout_template_ok(text,jsonb)', 'report_layout_templates_json(boolean)',
    'report_layout_template_save(text,text,text,text,jsonb,text,text)',
    'report_layout_template_archive(text,text)', 'report_layout_apply(text,text,jsonb,text)',
    'report_layout_choice_get(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_layouts_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_report_layouts(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_layout_templates_json(boolean) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_layout_template_save(text, text, text, text, jsonb, text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_layout_template_archive(text, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_layout_apply(text, text, jsonb, text) TO pmis_app;
    GRANT EXECUTE ON FUNCTION report_layout_choice_get(text) TO pmis_app;
    REVOKE ALL ON FUNCTION report_layouts_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION report_layouts_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION report_layout_template_ok(text, jsonb) FROM pmis_app;
  END IF;
END $$;

GRANT SELECT ON report_layout_templates, report_layout_choices TO pmis_definer;
GRANT SELECT ON report_layout_templates, report_layout_choices TO pmis_app;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON report_layout_templates, report_layout_choices FROM pmis_app;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_layout_templates_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'reports.layouts',
          'tables', jsonb_build_array('report_layout_templates', 'report_layout_choices'),
          'read', 'report_layouts_state', 'write', 'admin_set_report_layouts',
          'audit', jsonb_build_array('report_layouts_update', 'report_layout_template_update', 'report_layout_template_archive', 'report_layout_apply')),
        'C1-15: report layout templates (narrow table / cards / chart) and print preview — migration 10322.');
