-- 10285: additional PMO dashboard templates — program, contracts, finance (C1-8). Additive: one settings key, one table, six functions.
-- The three templates live in the settings key pmo.dashboard_templates (JSON + version): each names its base board (portfolio, intelligence
-- or project — the three base boards of R1-6/R1-7), its tiles reusing the base boards' tiles, whether it is enabled, and for which scopes.
-- One widget/KPI registry: a dashboard is a layout only. Each tile references a widget_code of the
-- registry (#1942) and, for a KPI tile, the metric_key of the one metrics dictionary; no KPI is
-- defined here and no value is computed here.
-- A dashboard created from a template is one row of pmo_dashboards; creating one is audited.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.dashboard_templates', '{"version": 1, "templates": [
  {"key": "program", "title_en": "Program", "title_ar": "البرنامج", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [
    {"key": "program-projects", "board": "portfolio", "kind": "list", "widget_code": "program-projects", "metric_key": null},
    {"key": "project-health", "board": "portfolio", "kind": "health", "widget_code": "project-health", "metric_key": "portfolio_health"},
    {"key": "upcoming-milestones", "board": "intelligence", "kind": "milestones", "widget_code": "upcoming-milestones", "metric_key": null},
    {"key": "program-risks", "board": "intelligence", "kind": "risks", "widget_code": "program-risks", "metric_key": "risk_exposure"}]},
  {"key": "contracts", "title_en": "Contracts", "title_ar": "العقود", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [
    {"key": "contracts-table", "board": "portfolio", "kind": "table", "widget_code": "contracts-table", "metric_key": null},
    {"key": "contracts-value", "board": "portfolio", "kind": "value", "widget_code": "contracts-value", "metric_key": "contracts_value"},
    {"key": "contracts-due", "board": "intelligence", "kind": "due-dates", "widget_code": "contracts-due", "metric_key": null},
    {"key": "contracts-at-risk", "board": "intelligence", "kind": "risks", "widget_code": "contracts-at-risk", "metric_key": "contracts_at_risk"}]},
  {"key": "finance", "title_en": "Finance", "title_ar": "المالية", "base_board": "portfolio", "enabled": true, "scopes": ["*"], "tiles": [
    {"key": "portfolio-budget", "board": "portfolio", "kind": "budget", "widget_code": "portfolio-budget", "metric_key": "portfolio_budget"},
    {"key": "cpi-deviation", "board": "intelligence", "kind": "evm", "widget_code": "cpi-deviation", "metric_key": "cpi"},
    {"key": "financial-s-curve", "board": "intelligence", "kind": "chart", "widget_code": "financial-s-curve", "metric_key": "earned_value"},
    {"key": "eac-forecast", "board": "project", "kind": "forecast", "widget_code": "eac-forecast", "metric_key": "eac"}]}
]}'::jsonb,
        'PMO dashboard templates (10285): program, contracts and finance templates with their tiles, enablement and scopes; changed only through admin_set_pmo_dashboard_templates.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_templates ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_templates_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_dashboard_templates_delete ON settings;
CREATE TRIGGER b_settings_pmo_dashboard_templates BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.dashboard_templates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_dashboard_templates_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.dashboard_templates' OR NEW.key = 'pmo.dashboard_templates') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_dashboard_templates_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.dashboard_templates') EXECUTE FUNCTION settings_guarded_keys();

CREATE TABLE IF NOT EXISTS pmo_dashboards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL UNIQUE,
  template_key text NOT NULL,
  scope text NOT NULL DEFAULT '*',
  definition jsonb NOT NULL,
  owner_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE pmo_dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE pmo_dashboards FORCE ROW LEVEL SECURITY;
ALTER TABLE pmo_dashboards OWNER TO pmis_definer;
REVOKE ALL ON pmo_dashboards FROM PUBLIC;
GRANT ALL ON pmo_dashboards TO pmis_definer;
DROP POLICY IF EXISTS pmo_dashboards_all ON pmo_dashboards;
CREATE POLICY pmo_dashboards_all ON pmo_dashboards FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION pmo_dashboard_templates_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.dashboard_templates';
  RETURN jsonb_build_object('version', coalesce((s.value ->> 'version')::int, 1),
    'templates', coalesce(s.value -> 'templates', '[]'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'can_edit', public.app_actor_is_system_admin());
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_dashboard_templates(p_templates jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; t jsonb; tile jsonb; keys text[] := ARRAY[]::text[];
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'PMO dashboard templates: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  IF p_templates IS NULL OR jsonb_typeof(p_templates) <> 'array' OR jsonb_array_length(p_templates) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/templates', 'invalid', 'At most 20 templates.')));
  END IF;
  FOR t IN SELECT * FROM jsonb_array_elements(p_templates) LOOP
    IF jsonb_typeof(t) <> 'object' OR (t ->> 'key') !~ '^[a-z0-9][a-z0-9_-]{0,59}$' OR (t ->> 'key') = ANY(keys)
      OR char_length(coalesce(t ->> 'title_en', '')) < 1 OR char_length(coalesce(t ->> 'title_en', '')) > 80
      OR (t ->> 'base_board') NOT IN ('portfolio', 'intelligence', 'project')
      OR jsonb_typeof(t -> 'tiles') <> 'array' OR jsonb_array_length(t -> 'tiles') > 40
      OR jsonb_typeof(t -> 'enabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(t -> 'scopes') <> 'array' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/templates', 'invalid', 'Each template needs a unique key, a title, a base board of portfolio, intelligence or project, at most 40 tiles, an enabled switch and scopes.')));
    END IF;
    keys := keys || (t ->> 'key');
    FOR tile IN SELECT * FROM jsonb_array_elements(t -> 'tiles') LOOP
      IF jsonb_typeof(tile) <> 'object' OR (tile ->> 'key') !~ '^[a-z0-9][a-z0-9_-]{0,59}$'
        OR (tile ->> 'board') NOT IN ('portfolio', 'intelligence', 'project')
        OR char_length(coalesce(tile ->> 'kind', '')) < 1 OR char_length(coalesce(tile ->> 'kind', '')) > 40
        OR coalesce(tile ->> 'widget_code', tile ->> 'key') !~ '^[a-z0-9][a-z0-9_-]{0,59}$'
        OR (tile -> 'metric_key' IS NOT NULL AND tile -> 'metric_key' <> 'null'::jsonb
            AND coalesce(tile ->> 'metric_key', '') !~ '^[a-z][a-z0-9_]{1,59}$') THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/templates', 'invalid', 'Each tile needs a key, a base board, a kind, a widget_code of the one widget registry and a metric_key of the metrics dictionary (or null).')));
      END IF;
    END LOOP;
  END LOOP;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.dashboard_templates' FOR UPDATE;
  cur := public.pmo_dashboard_templates_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('version', (cur ->> 'version')::int + 1, 'templates', p_templates),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.dashboard_templates';
  PERFORM public.log_audit_write('pmo_dashboard_templates_update', 'setting', 'pmo.dashboard_templates',
    jsonb_build_object('version', cur -> 'version', 'templates', cur -> 'templates'),
    jsonb_build_object('version', (cur ->> 'version')::int + 1, 'templates', p_templates), btrim(p_reason));
  RETURN public.pmo_dashboard_templates_json();
END $$;

CREATE OR REPLACE FUNCTION pmo_dashboard_preview(p_template_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); t jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT x INTO t FROM public.settings s, jsonb_array_elements(s.value -> 'templates') x
    WHERE s.key = 'pmo.dashboard_templates' AND x ->> 'key' = p_template_key;
  IF t IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('template', t);
END $$;

CREATE OR REPLACE FUNCTION pmo_dashboards_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'key', d.key, 'template_key', d.template_key, 'scope', d.scope,
      'definition', d.definition, 'owner_id', d.owner_id, 'created_at', d.created_at, 'updated_at', d.updated_at) ORDER BY d.created_at)
    FROM public.pmo_dashboards d WHERE d.owner_id = me), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION pmo_dashboard_create_from_template(p_template_key text, p_key text, p_name text, p_scope text DEFAULT '*') RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); t jsonb; def jsonb; row public.pmo_dashboards%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_key !~ '^[a-z0-9][a-z0-9_-]{0,59}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'A key of letters, digits, dash or underscore.')));
  END IF;
  IF char_length(btrim(coalesce(p_name, ''))) < 1 OR char_length(btrim(coalesce(p_name, ''))) > 80 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'invalid', 'A name of 1 to 80 characters.')));
  END IF;
  IF char_length(coalesce(p_scope, '*')) < 1 OR char_length(coalesce(p_scope, '*')) > 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'A scope of 1 to 120 characters.')));
  END IF;
  SELECT x INTO t FROM public.settings s, jsonb_array_elements(s.value -> 'templates') x
    WHERE s.key = 'pmo.dashboard_templates' AND x ->> 'key' = p_template_key;
  IF t IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT (t ->> 'enabled')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/template_key', 'invalid', 'This template is switched off.')));
  END IF;
  IF NOT ((t -> 'scopes') @> to_jsonb(ARRAY['*']) OR (t -> 'scopes') @> to_jsonb(ARRAY[coalesce(p_scope, '*')])) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/scope', 'invalid', 'This template is not enabled for this scope.')));
  END IF;
  -- Restart/replay safety: the same owner re-creating the same dashboard
  -- from the same template and scope gets the existing row back (no second
  -- row, no second audit event); a key owned by someone else, or reused for
  -- a different template/scope, is refused without revealing the owner.
  SELECT * INTO row FROM public.pmo_dashboards WHERE key = p_key;
  IF row.id IS NOT NULL THEN
    IF row.owner_id = me AND row.template_key = p_template_key AND row.scope = coalesce(p_scope, '*') THEN
      RETURN jsonb_build_object('id', row.id, 'key', row.key, 'template_key', row.template_key, 'scope', row.scope,
        'definition', row.definition, 'owner_id', row.owner_id, 'created_at', row.created_at,
        'updated_at', row.updated_at, 'idempotent_replay', true);
    END IF;
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'A dashboard with this key already exists.')));
  END IF;
  def := jsonb_build_object('name', btrim(p_name), 'template_key', p_template_key, 'base_board', t ->> 'base_board', 'tiles', t -> 'tiles');
  INSERT INTO public.pmo_dashboards (key, template_key, scope, definition, owner_id) VALUES (p_key, p_template_key, coalesce(p_scope, '*'), def, me) RETURNING * INTO row;
  PERFORM public.log_audit_write('pmo_dashboard_create', 'pmo_dashboard', row.id::text, NULL, jsonb_build_object('key', row.key, 'template_key', row.template_key, 'scope', row.scope), NULL);
  RETURN jsonb_build_object('id', row.id, 'key', row.key, 'template_key', row.template_key, 'scope', row.scope,
    'definition', row.definition, 'owner_id', row.owner_id, 'created_at', row.created_at, 'updated_at', row.updated_at);
END $$;

-- One dashboard read with the shared cross-filter: a board owned by someone else is hidden, never revealed; a board that does not take part
-- in the cross-filter keeps its definition and reports the filter as not applied. The filter only narrows: the definition is returned unchanged.
CREATE OR REPLACE FUNCTION pmo_dashboard_read(p_key text, p_filter jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); d public.pmo_dashboards%ROWTYPE; f jsonb := coalesce(p_filter, '{}'::jsonb);
  boards jsonb := coalesce((SELECT value -> 'boards' FROM public.settings WHERE key = 'pmo.cross_filter_boards'), '["portfolio", "intelligence", "project"]'::jsonb);
  cross_on boolean := coalesce((SELECT (value ->> 'enabled')::boolean FROM public.settings WHERE key = 'pmo.cross_filter_boards'), true);
  base_board text; participates boolean;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF jsonb_typeof(f) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/filter', 'invalid', 'An object.')));
  END IF;
  -- The project cross-filter binds by project identity (projects.id), never
  -- a display code, and only for a project the caller belongs to (or a
  -- System Admin): another project's filter is refused, not applied.
  IF f ? 'project' AND nullif(btrim(coalesce(f ->> 'project','')),'') IS NOT NULL THEN
    IF (f ->> 'project') !~ '^[0-9a-fA-F-]{36}$'
       OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = (f ->> 'project')::uuid)
       OR NOT (public.app_actor_is_system_admin()
               OR EXISTS (SELECT 1 FROM public.project_members pm
                           WHERE pm.project_id = (f ->> 'project')::uuid AND pm.user_id = me)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/filter/project', 'invalid', 'Project must be a project you belong to, by its id.')));
    END IF;
  END IF;
  IF (f ? 'project' AND char_length(f ->> 'project') > 120) OR (f ? 'program' AND char_length(f ->> 'program') > 120)
    OR (f ? 'portfolio' AND char_length(f ->> 'portfolio') > 120)
    OR (f ? 'from' AND (f ->> 'from') !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$')
    OR (f ? 'to' AND (f ->> 'to') !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/filter', 'invalid', 'Project, program and portfolio keys of at most 120 characters; from and to as YYYY-MM-DD.')));
  END IF;
  IF p_key IN ('portfolio', 'intelligence', 'project') THEN
    base_board := p_key;
    participates := cross_on AND (boards @> to_jsonb(ARRAY[p_key]) OR boards @> to_jsonb(ARRAY['*']));
    RETURN jsonb_build_object('key', p_key, 'kind', 'base', 'base_board', base_board, 'definition', jsonb_build_object('board', p_key),
      'filter', f, 'filter_applied', participates AND f <> '{}'::jsonb, 'visible', true);
  END IF;
  SELECT * INTO d FROM public.pmo_dashboards WHERE key = p_key;
  IF d IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF d.owner_id <> me THEN
    RETURN jsonb_build_object('key', p_key, 'kind', 'created', 'visible', false, 'filter', f, 'filter_applied', false);
  END IF;
  participates := cross_on AND (boards @> to_jsonb(ARRAY[p_key]) OR boards @> to_jsonb(ARRAY['*']));
  RETURN jsonb_build_object('key', d.key, 'kind', 'created', 'template_key', d.template_key, 'scope', d.scope,
    'definition', d.definition, 'filter', f, 'filter_applied', participates AND f <> '{}'::jsonb, 'visible', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_dashboard_templates_json()', 'admin_set_pmo_dashboard_templates(jsonb,text,integer)', 'pmo_dashboard_preview(text)', 'pmo_dashboards_json()', 'pmo_dashboard_create_from_template(text,text,text,text)', 'pmo_dashboard_read(text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_dashboard_templates_json(), admin_set_pmo_dashboard_templates(jsonb, text, integer), pmo_dashboard_preview(text), pmo_dashboards_json(), pmo_dashboard_create_from_template(text, text, text, text), pmo_dashboard_read(text, jsonb) TO pmis_app;
  END IF;
END $$;
