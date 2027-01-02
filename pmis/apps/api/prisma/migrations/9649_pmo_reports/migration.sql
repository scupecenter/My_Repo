-- ---------------------------------------------------------------------------------------------------------------------
-- BINDING MERGE ORDER (architecture priority 2): #3913 (migration 9645, dictionary tables)
-- merges BEFORE this PR (#3874, migration 9649). Metrics writing is tables-first:
-- admin_set_pmo_metric/admin_delete_pmo_metric write pmo_metric_definitions +
-- pmo_metric_inputs first and regenerate the pmo.metrics_dictionary setting mirror.
-- 9649_pmo_reports: PMO-09 reports — the metrics dictionary, the OData v4 datasets and the scheduled reports.
-- Report OUTPUTS only (content, dictionary, OData, scheduling). No export format, no mail and no file: that is the
-- separate export item. Mirror: db/sql/9649_pmo_reports.sql (kept identical to prisma/migrations/9649_pmo_reports/migration.sql).
-- Reuses, does not rebuild: the Report Center route contracts (#3474, open), the PDF engine for scheduled mail (#1994, open),
-- the OData setting odata.datasets (#3849, open) and the BI feed (1701: gate, per-read audit, scope reports:bi_read).
-- 1. Settings pmo.reports {unattended, default_window_days, max_rows} (admin door admin_set_pmo_reports, System Admin or a
--    settings-edit delegate for all regions, reason, If-Match, audit row pmo_reports_update).
-- 2. Setting pmo.metrics_dictionary: the dictionary, 8 seeded metrics. Each metric carries its definition, formula, inputs,
--    source, drill and unit. A direct count comes from the same query the drill-down lists; a weighted indicator returns its
--    formula, its inputs and its coverage ratio. Changed only through admin_set_pmo_metric / admin_delete_pmo_metric.
-- 3. Setting pmo.report_schedules: the schedules of every owner (daily, weekly, monthly; the portfolio report for one region,
--    the metrics it names, and recipients restricted to report readers). Own items only, at most 20 each. A schedule runs when its owner opens the schedules, or once
--    an hour without its owner while the pmo.reports switch is on (pmo_report_schedules_due_unattended).
-- 4. Table pmo_report_runs: one row per run (RLS, owner only; a System Admin reads all). The run is recorded idempotently by
--    the key sched-<schedule>-<due instant>, so a second run of the same due instant replays the same row.
-- 5. The shared scope: region (the caller's dashboard regions), as-of and the dashboard filter set (pmis.dash_sites). The
--    permissions and the filters are applied BEFORE any aggregation, so the dashboard, the OData datasets and a scheduled run
--    report the same figures. The PMO type is a setting and is never read here: no feature is gated by it.
-- Data reset (0152): pmo_report_runs is report output, deleted with the sites part; classified in data_reset_plan and docs/ops/data-reset.md.
-- No new role, permission key or token scope. The OData datasets serve under the feed gate until #3849 merges; pmo_odata_allowed
-- defers to bi_odata_cfg() when that function exists.
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.reports', '{"enabled": true, "odata_enabled": true, "scheduled_enabled": true, "unattended": false, "default_window_days": 30, "max_rows": 100, "drill_limit": 100, "max_schedules_per_owner": 20, "run_retention_days": 365, "notify_on_run": false, "notify_on_failure": true}'::jsonb,
        'PMO reports (9649): the scheduled-report switch and defaults. Changed only through admin_set_pmo_reports.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.metrics_dictionary',
        '{"items": [
          {"key": "sites_active", "title_en": "Active sites", "title_ar": "المواقع النشطة", "definition_en": "Sites in scope that are active and not cancelled.", "definition_ar": "المواقع ضمن النطاق النشطة وغير الملغاة.", "kind": "direct", "formula": "count(sites where is_active and overall_status <> ''cancelled'')", "inputs": [{"name": "sites", "source": "sites"}], "source": "sites", "drill": "sites", "unit": "sites", "active": true},
          {"key": "sites_cancelled", "title_en": "Cancelled sites", "title_ar": "المواقع الملغاة", "definition_en": "Sites in scope whose overall status is cancelled.", "definition_ar": "المواقع ضمن النطاق التي حالتها العامة ملغاة.", "kind": "direct", "formula": "count(sites where overall_status = ''cancelled'')", "inputs": [{"name": "sites", "source": "sites"}], "source": "sites", "drill": "sites", "unit": "sites", "active": true},
          {"key": "sites_with_phase", "title_en": "Sites with a project phase", "title_ar": "المواقع ذات مرحلة مشروع", "definition_en": "Sites in scope with a project phase set.", "definition_ar": "المواقع ضمن النطاق التي لها مرحلة مشروع محددة.", "kind": "direct", "formula": "count(sites in scope where project_phase is set)", "inputs": [{"name": "sites", "source": "sites"}], "source": "sites", "drill": "sites", "unit": "sites", "active": true},
          {"key": "sites_without_progress", "title_en": "Sites without measurable progress", "title_ar": "المواقع بلا تقدم قابل للقياس", "definition_en": "Sites in scope with no measured progress from the project status engine.", "definition_ar": "المواقع ضمن النطاق التي ليس لها تقدم مقاس من محرك حالة المشروع.", "kind": "direct", "formula": "count(sites in scope with no measured progress)", "inputs": [{"name": "progress_pct", "source": "dash_project_status"}], "source": "dash_project_status", "drill": "sites", "unit": "sites", "active": true},
          {"key": "portfolio_progress", "title_en": "Portfolio progress", "title_ar": "تقدم المحفظة", "definition_en": "Mean progress over the measured sites in scope.", "definition_ar": "متوسط التقدم على المواقع المقاسة ضمن النطاق.", "kind": "weighted", "formula": "mean(progress_pct) over measured sites", "inputs": [{"name": "progress_pct", "source": "dash_project_status"}], "source": "dash_project_status", "drill": "values", "unit": "percent", "active": true},
          {"key": "portfolio_planned", "title_en": "Portfolio planned progress", "title_ar": "التقدم المخطط للمحفظة", "definition_en": "Mean planned progress over the measured sites in scope that have a plan.", "definition_ar": "متوسط التقدم المخطط على المواقع المقاسة ضمن النطاق التي لها خطة.", "kind": "weighted", "formula": "mean(planned_pct) over measured sites with a plan", "inputs": [{"name": "planned_pct", "source": "dash_project_status"}], "source": "dash_project_status", "drill": "values", "unit": "percent", "active": true},
          {"key": "portfolio_ahead", "title_en": "Sites ahead of plan", "title_ar": "المواقع المتقدمة على الخطة", "definition_en": "Share of measured sites with a plan whose progress is at or ahead of the plan.", "definition_ar": "حصة المواقع المقاسة ذات الخطة التي تقدمها مساو للخطة أو متقدم عليها.", "kind": "weighted", "formula": "count(progress_pct >= planned_pct) / count(sites with a plan)", "inputs": [{"name": "progress_pct", "source": "dash_project_status"}, {"name": "planned_pct", "source": "dash_project_status"}], "source": "dash_project_status", "drill": "values", "unit": "ratio", "active": true},
          {"key": "metrics_coverage", "title_en": "Metrics coverage", "title_ar": "تغطية المقاييس", "definition_en": "Share of sites in scope with measured progress.", "definition_ar": "حصة المواقع ضمن النطاق ذات التقدم المقاس.", "kind": "weighted", "formula": "measured sites / sites in scope", "inputs": [{"name": "measured", "source": "dash_project_status"}, {"name": "sites", "source": "sites"}], "source": "dash_project_status", "drill": "values", "unit": "ratio", "active": true}
        ]}'::jsonb,
        'PMO reports (9649): the metrics dictionary. Changed only through admin_set_pmo_metric / admin_delete_pmo_metric.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.report_schedules', '{"items": []}'::jsonb,
        'PMO reports (9649): the scheduled reports of every owner; changed only through pmo_report_schedule_* (own items only).', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_reports ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_reports_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_reports_delete ON settings;
CREATE TRIGGER b_settings_pmo_reports BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.reports') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_reports_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.reports' OR NEW.key = 'pmo.reports') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_reports_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.reports') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_pmo_metrics ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_metrics_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_metrics_delete ON settings;
CREATE TRIGGER b_settings_pmo_metrics BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.metrics_dictionary') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_metrics_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.metrics_dictionary' OR NEW.key = 'pmo.metrics_dictionary') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_metrics_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.metrics_dictionary') EXECUTE FUNCTION settings_guarded_keys();

DROP TRIGGER IF EXISTS b_settings_pmo_schedules ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_schedules_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_schedules_delete ON settings;
CREATE TRIGGER b_settings_pmo_schedules BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.report_schedules') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_schedules_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.report_schedules' OR NEW.key = 'pmo.report_schedules') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_schedules_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.report_schedules') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION pmo_reports_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": true, "odata_enabled": true, "scheduled_enabled": true, "unattended": false, "default_window_days": 30, "max_rows": 100, "drill_limit": 100, "max_schedules_per_owner": 20, "run_retention_days": 365, "notify_on_run": false, "notify_on_failure": true}'::jsonb;
  k text; lo int; hi int;
  bad text; out jsonb := '{}'::jsonb;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The PMO report settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled','odata_enabled','scheduled_enabled','unattended','default_window_days','max_rows','drill_limit','max_schedules_per_owner','run_retention_days','notify_on_run','notify_on_failure');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','odata_enabled','scheduled_enabled','unattended','notify_on_run','notify_on_failure'] LOOP
    IF jsonb_typeof(p -> k) = 'boolean' THEN out := out || jsonb_build_object(k, p -> k);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', k || ' is true or false.');
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['default_window_days','max_rows','drill_limit','max_schedules_per_owner','run_retention_days'] LOOP
    lo := CASE k WHEN 'default_window_days' THEN 1 WHEN 'max_rows' THEN 10 WHEN 'drill_limit' THEN 1 WHEN 'max_schedules_per_owner' THEN 1 ELSE 30 END;
    hi := CASE k WHEN 'default_window_days' THEN 90 WHEN 'max_rows' THEN 500 WHEN 'drill_limit' THEN 500 WHEN 'max_schedules_per_owner' THEN 100 ELSE 3650 END;
    IF jsonb_typeof(p -> k) = 'number' AND (p ->> k) ~ '^[0-9]+$' AND (p ->> k)::int BETWEEN lo AND hi THEN
      out := out || jsonb_build_object(k, (p ->> k)::int);
    ELSIF p_strict THEN PERFORM public.wfe_err1('/' || k, 'invalid', format('%s is a whole number from %s to %s.', k, lo, hi));
    ELSE out := out || jsonb_build_object(k, d -> k); END IF;
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION pmo_reports_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.pmo_reports_normalize((SELECT value FROM public.settings WHERE key = 'pmo.reports'), false)
$$;

CREATE OR REPLACE FUNCTION pmo_reports_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.reports';
  RETURN public.pmo_reports_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.reports'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_reports(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.pmo_reports_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.reports', public.pmo_reports_normalize(NULL, false), 'PMO reports (9649): the scheduled-report switch and defaults. Changed only through admin_set_pmo_reports.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.reports' FOR UPDATE;
  cur := public.pmo_reports_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.reports') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the PMO report settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.reports';
  res := public.pmo_reports_state();
  PERFORM public.log_audit_write('pmo_reports_update', 'setting', 'pmo.reports', cur, public.pmo_reports_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The metrics dictionary
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pmo_metrics_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; items jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.metrics_dictionary';
  IF s.key IS NOT NULL AND jsonb_typeof(s.value -> 'items') = 'array' THEN items := s.value -> 'items'; END IF;
  RETURN jsonb_build_object('items', items,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.metrics_dictionary'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_pmo_metric(p_key text, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; items jsonb; old jsonb; nxt jsonb; validated jsonb := '{}'::jsonb; bad text; k text; el jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_]{0,59}$' THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'A metric key starts with a letter and holds letters, digits and underscores.');
  END IF;
  -- the definition, strictly validated (a bad value is a 422); the key comes from the path, not the body
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'A metric definition must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('title_en', 'title_ar', 'definition_en', 'definition_ar', 'kind', 'formula', 'inputs', 'source', 'drill', 'unit', 'active');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  FOR k IN SELECT unnest(ARRAY['title_en', 'title_ar']) LOOP
    IF jsonb_typeof(p_body -> k) <> 'string' OR char_length(btrim(p_body ->> k)) < 1 OR char_length(btrim(p_body ->> k)) > 120 THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'A title of 1 to 120 characters.');
    END IF;
    validated := validated || jsonb_build_object(k, btrim(p_body ->> k));
  END LOOP;
  FOR k IN SELECT unnest(ARRAY['definition_en', 'definition_ar']) LOOP
    IF jsonb_typeof(p_body -> k) <> 'string' OR char_length(btrim(p_body ->> k)) < 1 OR char_length(btrim(p_body ->> k)) > 1000 THEN
      PERFORM public.wfe_err1('/' || k, 'invalid', 'A definition of 1 to 1000 characters.');
    END IF;
    validated := validated || jsonb_build_object(k, btrim(p_body ->> k));
  END LOOP;
  IF (p_body ->> 'kind') IS NULL OR (p_body ->> 'kind') NOT IN ('direct', 'weighted', 'derived') THEN
    PERFORM public.wfe_err1('/kind', 'invalid', 'kind is direct, weighted or derived (a stored-value metric).');
  END IF;
  validated := validated || jsonb_build_object('kind', p_body ->> 'kind');
  IF jsonb_typeof(p_body -> 'formula') <> 'string' OR char_length(btrim(p_body ->> 'formula')) < 1 OR char_length(btrim(p_body ->> 'formula')) > 500 THEN
    PERFORM public.wfe_err1('/formula', 'invalid', 'A formula of 1 to 500 characters.');
  END IF;
  validated := validated || jsonb_build_object('formula', btrim(p_body ->> 'formula'));
  IF jsonb_typeof(p_body -> 'inputs') <> 'array' OR jsonb_array_length(p_body -> 'inputs') > 20 THEN
    PERFORM public.wfe_err1('/inputs', 'invalid', 'inputs is a list of at most 20.');
  END IF;
  FOR el IN SELECT value FROM jsonb_array_elements(p_body -> 'inputs') LOOP
    IF jsonb_typeof(el) <> 'object' THEN PERFORM public.wfe_err1('/inputs', 'invalid', 'Each input is an object with a name and a source.'); END IF;
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(el) key WHERE key NOT IN ('name', 'source');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/inputs', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
    IF jsonb_typeof(el -> 'name') <> 'string' OR (el ->> 'name') !~ '^[a-z][a-z0-9_]{0,59}$' THEN
      PERFORM public.wfe_err1('/inputs/name', 'invalid', 'An input name starts with a letter and holds letters, digits and underscores.');
    END IF;
    IF jsonb_typeof(el -> 'source') <> 'string' OR char_length(btrim(el ->> 'source')) < 1 OR char_length(btrim(el ->> 'source')) > 60 THEN
      PERFORM public.wfe_err1('/inputs/source', 'invalid', 'An input source of 1 to 60 characters.');
    END IF;
  END LOOP;
  validated := validated || jsonb_build_object('inputs', p_body -> 'inputs');
  IF (p_body ->> 'source') IS NULL OR (p_body ->> 'source') NOT IN ('sites', 'dash_project_status', 'dictionary') THEN
    PERFORM public.wfe_err1('/source', 'invalid', 'source is sites, dash_project_status or dictionary.');
  END IF;
  validated := validated || jsonb_build_object('source', p_body ->> 'source');
  IF (p_body ->> 'drill') IS NULL OR (p_body ->> 'drill') NOT IN ('sites', 'values', 'none') THEN
    PERFORM public.wfe_err1('/drill', 'invalid', 'drill is sites, values or none.');
  END IF;
  validated := validated || jsonb_build_object('drill', p_body ->> 'drill');
  IF (p_body ->> 'unit') IS NULL OR (p_body ->> 'unit') NOT IN ('count','percent','ratio','days','sites','currency','score') THEN
    PERFORM public.wfe_err1('/unit', 'invalid', 'unit is count, percent, ratio, days, sites, currency or score.');
  END IF;
  validated := validated || jsonb_build_object('unit', btrim(p_body ->> 'unit'));
  IF jsonb_typeof(p_body -> 'active') <> 'boolean' THEN PERFORM public.wfe_err1('/active', 'invalid', 'active is true or false.'); END IF;
  validated := validated || jsonb_build_object('active', p_body -> 'active');
  -- Formula/input integrity: inputs are unique, an active metric names at
  -- least one input, and only a metric with a computation may be active
  -- (an active metric without one would break every consumer that iterates
  -- the dictionary: BI feed, Report Center, scheduled runs).
  IF (SELECT count(*) FROM jsonb_array_elements(p_body -> 'inputs')) <>
     (SELECT count(DISTINCT el2 ->> 'name') FROM jsonb_array_elements(p_body -> 'inputs') el2) THEN
    PERFORM public.wfe_err1('/inputs', 'invalid', 'Input names are unique within a metric.');
  END IF;
  IF (p_body ->> 'active')::boolean AND jsonb_array_length(p_body -> 'inputs') = 0 THEN
    PERFORM public.wfe_err1('/inputs', 'invalid', 'An active metric names at least one input.');
  END IF;
  IF (p_body ->> 'active')::boolean AND (p_body ->> 'kind') <> 'derived'
     AND p_key NOT IN ('sites_active','sites_cancelled','sites_with_phase','sites_without_progress','portfolio_progress','portfolio_planned','portfolio_ahead','metrics_coverage') THEN
    PERFORM public.wfe_err1('/active', 'invalid', 'This metric has no computation yet; save it inactive, or as kind derived when a contributor records its stored values.');
  END IF;
  
  nxt := jsonb_build_object('key', p_key) || validated;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.metrics_dictionary', '{"items": []}'::jsonb, 'PMO reports (9649): the metrics dictionary. Changed only through admin_set_pmo_metric / admin_delete_pmo_metric.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.metrics_dictionary' FOR UPDATE;
  cur := public.pmo_metrics_json();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.metrics_dictionary') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  items := coalesce(cur -> 'items', '[]'::jsonb);
  SELECT x INTO old FROM jsonb_array_elements(items) x WHERE x ->> 'key' = p_key;
  IF old IS NULL THEN
    SELECT x INTO old FROM jsonb_array_elements(coalesce(cur -> 'stored_items', '[]'::jsonb)) x WHERE x ->> 'key' = p_key;
  END IF;
  IF old IS NOT NULL AND (old - 'row_version') = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This is already the metric definition in force.'));
  END IF;
  -- A metric a schedule names may not be switched off either: every run of
  -- that schedule would then fail on a metric the value door refuses.
  IF NOT (p_body ->> 'active')::boolean AND EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) x
             WHERE s.key = 'pmo.report_schedules' AND (x -> 'spec' -> 'metrics') ? p_key) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A schedule uses this metric. Remove it from the schedule first.'));
  END IF;
  -- TABLES FIRST (architecture priority 2, binding order #3913 before #3874):
  -- the dictionary tables of 9645 are the single source. The definition and its
  -- inputs are written there first; the pmo.metrics_dictionary setting is then
  -- regenerated from the tables as a mirror for older readers, in the same
  -- transaction. The setting is never written first and copied back.
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                    AND column_name = 'definition_en') THEN
    EXECUTE $q$
      INSERT INTO public.pmo_metric_definitions
        (key, name_en, name_ar, definition_en, definition_ar, formula, unit, scope,
         recomputable, kind, source, drill, active, updated_at, updated_by)
      VALUES ($1 ->> 'key', $1 ->> 'title_en', $1 ->> 'title_ar', $1 ->> 'definition_en',
              $1 ->> 'definition_ar', $1 ->> 'formula', $1 ->> 'unit', 'all',
              ($1 ->> 'kind') IN ('direct', 'weighted'), $1 ->> 'kind', $1 ->> 'source',
              $1 ->> 'drill', coalesce(($1 ->> 'active')::boolean, true), now(), public.app_actor())
      ON CONFLICT (key) DO UPDATE SET
        name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
        definition_en = EXCLUDED.definition_en, definition_ar = EXCLUDED.definition_ar,
        formula = EXCLUDED.formula, unit = EXCLUDED.unit,
        recomputable = EXCLUDED.recomputable, kind = EXCLUDED.kind,
        source = EXCLUDED.source, drill = EXCLUDED.drill, active = EXCLUDED.active,
        row_version = public.pmo_metric_definitions.row_version + 1,
        updated_at = now(), updated_by = public.app_actor() $q$ USING nxt;
    EXECUTE $q$ DELETE FROM public.pmo_metric_inputs WHERE metric_key = $1 $q$ USING p_key;
    EXECUTE $q$
      INSERT INTO public.pmo_metric_inputs (metric_key, name, source)
      SELECT $1, i ->> 'name', i ->> 'source'
        FROM jsonb_array_elements(coalesce($2 -> 'inputs', '[]'::jsonb)) i
      ON CONFLICT (metric_key, name) DO UPDATE SET source = EXCLUDED.source $q$ USING p_key, nxt;
    UPDATE public.settings SET value = jsonb_build_object('items', public.pmo_dictionary_items()),
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.metrics_dictionary';
  ELSE
    -- Standalone fallback (9645 not merged yet): the setting is the only store.
    UPDATE public.settings SET value = jsonb_build_object('items',
        coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(items) x WHERE x ->> 'key' <> p_key), '[]'::jsonb) || jsonb_build_array(nxt)),
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.metrics_dictionary';
  END IF;
  PERFORM public.log_audit_write('pmo_metric_save', 'pmo_metric', p_key, old, nxt, btrim(p_reason));
  RETURN public.pmo_metrics_json();
END $$;

CREATE OR REPLACE FUNCTION admin_delete_pmo_metric(p_key text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; items jsonb; old jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_key IS NULL OR p_key !~ '^[a-z][a-z0-9_]{0,59}$' THEN
    PERFORM public.wfe_err1('/key', 'invalid', 'A metric key starts with a letter and holds letters, digits and underscores.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.metrics_dictionary' FOR UPDATE;
  cur := public.pmo_metrics_json();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.metrics_dictionary') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  items := coalesce(cur -> 'items', '[]'::jsonb);
  SELECT x INTO old FROM jsonb_array_elements(items) x WHERE x ->> 'key' = p_key;
  IF old IS NULL THEN
    SELECT x INTO old FROM jsonb_array_elements(coalesce(cur -> 'stored_items', '[]'::jsonb)) x WHERE x ->> 'key' = p_key;
  END IF;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) x
             WHERE s.key = 'pmo.report_schedules' AND (x -> 'spec' -> 'metrics') ? p_key) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A schedule uses this metric. Remove it from the schedule first.'));
  END IF;
  -- TABLES FIRST (architecture priority 2): deactivate in the dictionary
  -- tables first, then regenerate the setting mirror from the tables.
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                    AND column_name = 'definition_en') THEN
    EXECUTE $q$
      UPDATE public.pmo_metric_definitions
         SET active = false, row_version = row_version + 1,
             updated_at = now(), updated_by = public.app_actor()
       WHERE key = $1 $q$ USING p_key;
    UPDATE public.settings SET value = jsonb_build_object('items', public.pmo_dictionary_items()),
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.metrics_dictionary';
  ELSE
    UPDATE public.settings SET value = jsonb_build_object('items',
        coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(items) x WHERE x ->> 'key' <> p_key), '[]'::jsonb)),
      updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.metrics_dictionary';
  END IF;
  PERFORM public.log_audit_write('pmo_metric_delete', 'pmo_metric', p_key, old, NULL, btrim(p_reason));
  RETURN public.pmo_metrics_json();
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The scheduled reports (0251 pattern: the items live in the settings key, the functions only ever show and change
-- the caller's own items; a schedule runs in the owner's own request, or once an hour without its owner)
-- ---------------------------------------------------------------------------------------------------------------------
-- The first instant after p_after that the schedule's day starts, in the project time zone (calc.timezone, default Africa/Tripoli).
CREATE OR REPLACE FUNCTION pmo_report_schedule_next(p_item jsonb, p_after timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tz text := coalesce(public.calc_setting('calc.timezone', '"Africa/Tripoli"'::jsonb) #>> '{}', 'Africa/Tripoli'); d date := (p_after AT TIME ZONE tz)::date; i int;
BEGIN
  IF p_item ->> 'cadence' = 'daily' THEN
    d := d + 1;
  ELSIF p_item ->> 'cadence' = 'weekly' THEN
    FOR i IN 1..7 LOOP d := d + 1; EXIT WHEN extract(dow FROM d)::int = (p_item ->> 'weekday')::int; END LOOP;
  ELSE
    FOR i IN 1..35 LOOP d := d + 1; EXIT WHEN extract(day FROM d)::int = (p_item ->> 'day_of_month')::int; END LOOP;
  END IF;
  RETURN (d::timestamp) AT TIME ZONE tz;
END $$;

CREATE OR REPLACE FUNCTION pmo_report_schedules_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(x - 'owner_id' || jsonb_build_object(
      'next_due_at', public.pmo_report_schedule_next(x, coalesce((x ->> 'last_started_at')::timestamptz, (x ->> 'created_at')::timestamptz)),
      'due', (x ->> 'enabled')::boolean AND now() >= public.pmo_report_schedule_next(x, coalesce((x ->> 'last_started_at')::timestamptz, (x ->> 'created_at')::timestamptz)))
      ORDER BY x ->> 'created_at')
    FROM public.settings s, jsonb_array_elements(s.value -> 'items') x WHERE s.key = 'pmo.report_schedules' AND x ->> 'owner_id' = me::text), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION pmo_report_schedule_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); k text; id uuid; old jsonb; nw jsonb; items jsonb; nm text; cad text; spec jsonb; n int; el jsonb; dict jsonb; bad text; regs int[];
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.pmo_reports_require('scheduled_enabled');
  IF NOT coalesce(public.app_has_permission(me, 'dashboard', 'view'::"PermissionAction"), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A report schedule needs the dashboard view right.'));
  END IF;
  IF p_item IS NULL OR jsonb_typeof(p_item) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'A schedule must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_item) key
   WHERE key NOT IN ('id', 'name', 'cadence', 'weekday', 'day_of_month', 'spec', 'enabled', 'unattended');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  nm := btrim(coalesce(p_item ->> 'name', ''));
  IF char_length(nm) < 1 OR char_length(nm) > 80 THEN
    PERFORM public.wfe_err1('/name', 'invalid', 'A name of 1 to 80 characters.');
  END IF;
  cad := p_item ->> 'cadence';
  IF cad IS NULL OR cad NOT IN ('daily', 'weekly', 'monthly') THEN
    PERFORM public.wfe_err1('/cadence', 'invalid', 'daily, weekly or monthly.');
  END IF;
  IF cad = 'weekly' AND (jsonb_typeof(p_item -> 'weekday') IS DISTINCT FROM 'number' OR (p_item ->> 'weekday') !~ '^[0-6]$') THEN
    PERFORM public.wfe_err1('/weekday', 'invalid', 'A weekday from 0 (Sunday) to 6.');
  END IF;
  IF cad = 'monthly' AND (jsonb_typeof(p_item -> 'day_of_month') IS DISTINCT FROM 'number' OR (p_item ->> 'day_of_month') !~ '^([1-9]|1[0-9]|2[0-8])$') THEN
    PERFORM public.wfe_err1('/day_of_month', 'invalid', 'A day of the month from 1 to 28.');
  END IF;
  spec := coalesce(p_item -> 'spec', '{}'::jsonb);
  IF jsonb_typeof(spec) <> 'object' OR length(spec::text) > 4000 THEN
    PERFORM public.wfe_err1('/spec', 'invalid', 'An object with a report, metrics and regions.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(spec) key
   WHERE key NOT IN ('report_key', 'metrics', 'regions', 'from', 'to', 'recipients');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/spec', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF spec ? 'report_key' AND (spec ->> 'report_key') <> 'portfolio' THEN
    PERFORM public.wfe_err1('/spec/report_key', 'invalid', 'report_key is portfolio.');
  END IF;
  IF spec ? 'metrics' THEN
    IF jsonb_typeof(spec -> 'metrics') <> 'array' OR jsonb_array_length(spec -> 'metrics') > 20 THEN
      PERFORM public.wfe_err1('/spec/metrics', 'invalid', 'metrics is a list of at most 20.');
    END IF;
    -- Tables-first: validate against the dictionary doors (tables when 9645
    -- is present, setting fallback standalone), never the mirror directly.
    dict := coalesce(public.pmo_dictionary_items(), '[]'::jsonb)
         || coalesce(public.pmo_dictionary_stored_items(), '[]'::jsonb);
    FOR el IN SELECT value FROM jsonb_array_elements(spec -> 'metrics') LOOP
      IF jsonb_typeof(el) <> 'string' OR (el #>> '{}') !~ '^[a-z][a-z0-9_]{0,59}$'
         OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(dict) d
                         WHERE d ->> 'key' = (el #>> '{}') AND coalesce((d ->> 'active')::boolean, false)) THEN
        PERFORM public.wfe_err1('/spec/metrics', 'invalid', 'Each metric is an active key of the metrics dictionary.');
      END IF;
    END LOOP;
  END IF;
  IF spec ? 'regions' THEN
    IF jsonb_typeof(spec -> 'regions') <> 'array' OR jsonb_array_length(spec -> 'regions') > 1 THEN
      PERFORM public.wfe_err1('/spec/regions', 'invalid', 'regions holds at most one region.');
    END IF;
    FOR el IN SELECT value FROM jsonb_array_elements(spec -> 'regions') LOOP
      IF jsonb_typeof(el) <> 'number' OR (el #>> '{}') !~ '^[0-9]+$' OR (el #>> '{}')::int NOT BETWEEN 1 AND 99 THEN
        PERFORM public.wfe_err1('/spec/regions', 'invalid', 'A region is 1 to 99.');
      END IF;
    END LOOP;
  END IF;
  -- the named region must be one of the caller's own dashboard regions
  IF spec ? 'regions' AND jsonb_array_length(spec -> 'regions') > 0 THEN
    regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
    IF regs IS NOT NULL AND NOT ((spec -> 'regions' ->> 0)::int = ANY(regs)) THEN
      PERFORM public.wfe_err1('/spec/regions', 'invalid', 'The region is outside the regions you may view.');
    END IF;
  END IF;
  -- recipients are restricted to report readers: a named recipient must hold the dashboard view right
  -- (the same right every report read needs), checked live at save time; delivery itself is the export item
  IF spec ? 'recipients' THEN
    IF jsonb_typeof(spec -> 'recipients') <> 'array' OR jsonb_array_length(spec -> 'recipients') > 20 THEN
      PERFORM public.wfe_err1('/spec/recipients', 'invalid', 'recipients is a list of at most 20 report readers.');
    END IF;
    FOR el IN SELECT value FROM jsonb_array_elements(spec -> 'recipients') LOOP
      IF jsonb_typeof(el) <> 'string' OR (el #>> '{}') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
         OR NOT coalesce(public.app_has_permission((el #>> '{}')::uuid, 'dashboard', 'view'::"PermissionAction"), false) THEN
        PERFORM public.wfe_err1('/spec/recipients', 'invalid', 'Each recipient is a report reader (a user with the dashboard view right).');
      END IF;
    END LOOP;
    spec := jsonb_set(spec, '{recipients}', coalesce((SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(spec -> 'recipients') x), '[]'::jsonb));
  END IF;
  FOR k IN SELECT unnest(ARRAY['from', 'to']) LOOP
    IF spec ? k THEN
      IF jsonb_typeof(spec -> k) <> 'string' OR (spec ->> k) !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
         OR to_date(spec ->> k, 'YYYY-MM-DD')::text <> (spec ->> k) THEN
        PERFORM public.wfe_err1('/spec/' || k, 'invalid', 'A date, YYYY-MM-DD.');
      END IF;
    END IF;
  END LOOP;
  IF spec ? 'from' AND spec ? 'to' AND to_date(spec ->> 'from', 'YYYY-MM-DD') > to_date(spec ->> 'to', 'YYYY-MM-DD') THEN
    PERFORM public.wfe_err1('/spec/to', 'invalid', 'to is on or after from.');
  END IF;
  IF p_item ? 'enabled' AND jsonb_typeof(p_item -> 'enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/enabled', 'invalid', 'true or false.');
  END IF;
  IF p_item ? 'unattended' AND jsonb_typeof(p_item -> 'unattended') <> 'boolean' THEN
    PERFORM public.wfe_err1('/unattended', 'invalid', 'true or false.');
  END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.report_schedules' FOR UPDATE;
  SELECT value -> 'items' INTO items FROM public.settings WHERE key = 'pmo.report_schedules';
  items := coalesce(items, '[]'::jsonb);
  IF p_item ->> 'id' IS NOT NULL THEN
    IF (p_item ->> 'id') !~ '^[0-9a-fA-F-]{36}$' THEN PERFORM public.wf_err('not_found'); END IF;
    id := (p_item ->> 'id')::uuid;
    SELECT x INTO old FROM jsonb_array_elements(items) x WHERE x ->> 'id' = id::text AND x ->> 'owner_id' = me::text;
    IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    SELECT count(*) INTO n FROM jsonb_array_elements(items) x WHERE x ->> 'owner_id' = me::text;
    IF n >= coalesce((public.pmo_reports_cfg() ->> 'max_schedules_per_owner')::int, 20) THEN
      PERFORM public.wfe_err1('/', 'limit', 'The scheduled-report limit in Settings is reached.'); END IF;
    id := gen_random_uuid();
  END IF;
  nw := jsonb_build_object('id', id, 'owner_id', me, 'name', nm, 'cadence', cad,
    'spec', spec || jsonb_build_object('report_key', coalesce(spec ->> 'report_key', 'portfolio')),
    'enabled', coalesce((p_item ->> 'enabled')::boolean, true),
    'unattended', coalesce((p_item ->> 'unattended')::boolean, false),
    'created_at', coalesce(old ->> 'created_at', clock_timestamp()::text),
    'last_started_at', old -> 'last_started_at', 'last_run_id', old -> 'last_run_id', 'last_error', NULL::text)
    || CASE WHEN cad = 'weekly' THEN jsonb_build_object('weekday', (p_item ->> 'weekday')::int) ELSE '{}'::jsonb END
    || CASE WHEN cad = 'monthly' THEN jsonb_build_object('day_of_month', (p_item ->> 'day_of_month')::int) ELSE '{}'::jsonb END;
  UPDATE public.settings SET value = jsonb_build_object('items',
      coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(items) x WHERE x ->> 'id' <> id::text), '[]'::jsonb) || jsonb_build_array(nw)),
    updated_by = me, updated_at = clock_timestamp() WHERE key = 'pmo.report_schedules';
  PERFORM public.log_audit_write('pmo_report_schedule_save', 'pmo_report_schedule', id::text, old - 'owner_id', nw - 'owner_id', NULL);
  RETURN public.pmo_report_schedules_json();
END $$;

CREATE OR REPLACE FUNCTION pmo_report_schedule_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); old jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.report_schedules' FOR UPDATE;
  SELECT x INTO old FROM public.settings s, jsonb_array_elements(s.value -> 'items') x WHERE s.key = 'pmo.report_schedules' AND x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text;
  IF old IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('items', coalesce((SELECT jsonb_agg(x) FROM jsonb_array_elements(value -> 'items') x WHERE x ->> 'id' <> p_id::text), '[]'::jsonb)),
    updated_by = me, updated_at = clock_timestamp() WHERE key = 'pmo.report_schedules';
  PERFORM public.log_audit_write('pmo_report_schedule_delete', 'pmo_report_schedule', p_id::text, old - 'owner_id', NULL, NULL);
  RETURN public.pmo_report_schedules_json();
END $$;

-- The API calls this after it tried to run a due schedule: the run id (or the error) is recorded and the next due instant moves on.
CREATE OR REPLACE FUNCTION pmo_report_schedule_mark(p_id uuid, p_run uuid, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.report_schedules' FOR UPDATE;
  UPDATE public.settings SET value = jsonb_build_object('items', (SELECT coalesce(jsonb_agg(
      CASE WHEN x ->> 'id' = p_id::text AND x ->> 'owner_id' = me::text
           THEN x || jsonb_build_object('last_started_at', clock_timestamp()::text, 'last_run_id', p_run, 'last_error', left(p_error, 300)) ELSE x END), '[]'::jsonb)
      FROM jsonb_array_elements(value -> 'items') x)),
    updated_by = me, updated_at = clock_timestamp() WHERE key = 'pmo.report_schedules';
END $$;

-- The hourly unattended pass reads this with no actor (job context, no person): the due schedules whose owners marked them
-- unattended, only while the pmo.reports switch is on. Nothing here checks an actor.
CREATE OR REPLACE FUNCTION pmo_report_schedules_due_unattended() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE unattended_on boolean := coalesce((public.pmo_reports_cfg() ->> 'unattended')::boolean, false);
BEGIN
  IF NOT unattended_on OR NOT coalesce((public.pmo_reports_cfg() ->> 'enabled')::boolean, true)
     OR NOT coalesce((public.pmo_reports_cfg() ->> 'scheduled_enabled')::boolean, true) THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', x ->> 'id', 'owner_id', x ->> 'owner_id', 'name', x ->> 'name', 'spec', x -> 'spec',
      'next_due_at', public.pmo_report_schedule_next(x, coalesce((x ->> 'last_started_at')::timestamptz, (x ->> 'created_at')::timestamptz))) ORDER BY x ->> 'created_at')
    FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
    WHERE s.key = 'pmo.report_schedules' AND (x ->> 'enabled')::boolean AND coalesce((x ->> 'unattended')::boolean, false)
      AND now() >= public.pmo_report_schedule_next(x, coalesce((x ->> 'last_started_at')::timestamptz, (x ->> 'created_at')::timestamptz))), '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The runs of the scheduled reports: one row per run, owner only
-- ---------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pmo_report_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid,
  owner_id uuid NOT NULL,
  report_key text NOT NULL,
  scope jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'succeeded', 'failed')),
  result jsonb,
  error text,
  idempotency_key text NOT NULL UNIQUE,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz
);

ALTER TABLE pmo_report_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON pmo_report_runs;
CREATE POLICY rls_select ON pmo_report_runs FOR SELECT
  USING (public.app_is_seeding() OR owner_id = public.app_actor() OR public.app_actor_is_system_admin());
DROP POLICY IF EXISTS rls_insert ON pmo_report_runs;
CREATE POLICY rls_insert ON pmo_report_runs FOR INSERT
  WITH CHECK (public.app_is_seeding() OR owner_id = public.app_actor());
DROP POLICY IF EXISTS rls_update ON pmo_report_runs;
CREATE POLICY rls_update ON pmo_report_runs FOR UPDATE
  USING (public.app_is_seeding() OR owner_id = public.app_actor())
  WITH CHECK (public.app_is_seeding() OR owner_id = public.app_actor());
DROP POLICY IF EXISTS rls_delete ON pmo_report_runs;
CREATE POLICY rls_delete ON pmo_report_runs FOR DELETE
  USING (public.app_is_seeding() OR owner_id = public.app_actor()
         OR public.app_ctx() ->> 'via' = 'job');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_report_runs TO pmis_definer;

-- The hourly unattended pass is a registered loop (Report2 A2): its code joins the job registry so the registry list,
-- the run history and the gate name the same thing; the pass itself is gated by jobEnabled and fails open.
INSERT INTO job_registry (code, label_en, label_ar, cadence) VALUES
  ('pmo_report_schedules', 'Scheduled PMO reports', 'التقارير المجدولة لإدارة المشاريع', 'hourly')
ON CONFLICT (code) DO NOTHING;

-- Data reset coverage (0152): the runs are report outputs, deleted with the sites part.
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_report_runs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_report_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('pmo_report_runs' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_report_runs'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.pmo_report_runs TO pmis_reset_owner;

-- Records a run idempotently by its key (sched-<schedule>-<due instant>): a second record of the same due instant
-- returns the row that is already there. The run starts as running; pmo_report_run_finish closes it.
CREATE OR REPLACE FUNCTION pmo_report_run_record(p_schedule uuid, p_owner uuid, p_report_key text, p_scope jsonb, p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r jsonb; v_created boolean := false;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.pmo_reports_require('scheduled_enabled');
  IF NOT coalesce(public.app_has_permission(me, 'dashboard', 'view'::"PermissionAction"), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A report run needs the dashboard view right.'));
  END IF;
  IF p_key IS NULL OR p_key !~ '^sched-[0-9a-f-]{36}-[0-9T:.+Z-]+$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key', 'invalid', 'An idempotency key of one schedule and one due instant.')));
  END IF;
  IF p_schedule IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) x
      WHERE s.key = 'pmo.report_schedules' AND x ->> 'id' = p_schedule::text AND x ->> 'owner_id' = me::text) AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_owner <> me AND NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A run is recorded for its own owner.'));
  END IF;
  INSERT INTO public.pmo_report_runs (schedule_id, owner_id, report_key, scope, idempotency_key)
  VALUES (p_schedule, p_owner, p_report_key, coalesce(p_scope, '{}'::jsonb), p_key)
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING to_jsonb(pmo_report_runs) INTO r;
  IF r IS NOT NULL THEN
    v_created := true;
  ELSE
    SELECT to_jsonb(pmo_report_runs) INTO r FROM public.pmo_report_runs WHERE idempotency_key = p_key;
  END IF;
  -- created tells the caller whether THIS call owns the run: only the creator
  -- computes, finishes and notifies; a concurrent replay returns the row as-is.
  RETURN r || jsonb_build_object('created', v_created);
END $$;

CREATE OR REPLACE FUNCTION pmo_report_run_finish(p_id uuid, p_status text, p_result jsonb, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r public.pmo_report_runs%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('succeeded', 'failed') THEN
    PERFORM public.wfe_err1('/status', 'invalid', 'status is succeeded or failed.');
  END IF;
  SELECT * INTO r FROM public.pmo_report_runs WHERE id = p_id FOR UPDATE;
  IF r.id IS NULL OR (r.owner_id <> me AND NOT coalesce(public.app_actor_is_system_admin(), false)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF r.status <> 'running' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This run is already closed.'));
  END IF;
  UPDATE public.pmo_report_runs SET status = p_status, result = p_result, error = left(p_error, 1000), finished_at = clock_timestamp() WHERE id = p_id;
  RETURN (SELECT to_jsonb(pmo_report_runs) FROM public.pmo_report_runs WHERE id = p_id);
END $$;

CREATE OR REPLACE FUNCTION pmo_report_runs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); admin boolean := coalesce(public.app_actor_is_system_admin(), false);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(r) ORDER BY r.started_at DESC)
    FROM (SELECT * FROM public.pmo_report_runs WHERE admin OR owner_id = me ORDER BY started_at DESC LIMIT 100) r), '[]'::jsonb),
    'total_count', (SELECT count(*) FROM public.pmo_report_runs WHERE admin OR owner_id = me),
    'truncated', (SELECT count(*) FROM public.pmo_report_runs WHERE admin OR owner_id = me) > 100);
END $$;

CREATE OR REPLACE FUNCTION pmo_report_run_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); r jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT to_jsonb(pmo_report_runs) INTO r FROM public.pmo_report_runs
   WHERE id = p_id AND (owner_id = me OR coalesce(public.app_actor_is_system_admin(), false));
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- The shared scope and the computations. Every figure is computed from the same scope: the caller's dashboard regions,
-- the region asked for, and the dashboard filter set (pmis.dash_sites). The permissions and the filters are applied
-- BEFORE any aggregation. A site the engine cannot measure is returned unmeasured, never as zero progress.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pmo_in_scope_site(p_site uuid, p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_site public.sites%ROWTYPE; regs int[]; ds text;
BEGIN
  SELECT * INTO v_site FROM public.sites s2 WHERE s2.id = p_site;
  IF v_site.id IS NULL THEN RETURN false; END IF;
  IF NOT v_site.is_active OR v_site.overall_status = 'cancelled' THEN RETURN false; END IF;
  IF p_region IS NOT NULL AND v_site.region_id <> p_region THEN RETURN false; END IF;
  regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
  IF regs IS NOT NULL AND NOT (v_site.region_id = ANY(regs)) THEN RETURN false; END IF;
  ds := coalesce(current_setting('pmis.dash_sites', true), '');
  IF ds = 'none' THEN RETURN false; END IF;
  IF ds <> '' AND NOT (v_site.id::text = ANY(string_to_array(ds, ','))) THEN RETURN false; END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION pmo_site_progress(p_site uuid, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); v_site record; r jsonb; card jsonb; acts jsonb;
BEGIN
  SELECT s2.id AS id, s2.site_code AS site_code, s2.name AS name, s2.name_ar AS name_ar, s2.region_id AS region_id,
         s2.project_phase AS project_phase
    INTO v_site FROM public.sites s2 WHERE s2.id = p_site;
  IF v_site.id IS NULL THEN RETURN NULL; END IF;
  BEGIN
    SELECT public.dash_project_status(v_as_of, NULL::int, p_site, 'none'::text, NULL::uuid, false) INTO r;
  EXCEPTION WHEN OTHERS THEN r := NULL; END;
  card := coalesce(r -> 'ps' -> 'card', '{}'::jsonb);
  acts := coalesce(card -> 'activities', '[]'::jsonb);
  RETURN jsonb_build_object(
    'site_id', v_site.id, 'site_code', v_site.site_code, 'site_name', v_site.name, 'site_name_ar', v_site.name_ar,
    'region_id', v_site.region_id, 'project_phase', v_site.project_phase,
    'progress_pct', CASE WHEN jsonb_typeof(card -> 'progress_pct') = 'number' THEN (card ->> 'progress_pct')::numeric ELSE NULL END,
    'planned_pct', CASE WHEN jsonb_typeof(card -> 'planned_pct') = 'number' THEN (card ->> 'planned_pct')::numeric ELSE NULL END,
    'measured', jsonb_typeof(acts) = 'array' AND jsonb_array_length(acts) > 0 AND jsonb_typeof(card -> 'progress_pct') = 'number');
END $$;

-- The per-site progress of every site in scope from ONE run of the project-status engine (group_by site),
-- never one engine run per site: the engine is the single source of the progress figure, and a run per site
-- holds its transaction (and its locks) for minutes on a full portfolio. A scoped site the engine returns no
-- measured row for is unmeasured, never zero progress.
CREATE OR REPLACE FUNCTION pmo_progress_rows(p_region integer, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); regs int[]; ds text; r jsonb; eng jsonb := '[]'::jsonb;
BEGIN
  regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
  ds := coalesce(current_setting('pmis.dash_sites', true), '');
  BEGIN
    SELECT public.dash_project_status(v_as_of, p_region, NULL::uuid, 'site'::text, NULL::uuid, false) INTO r;
  EXCEPTION WHEN OTHERS THEN r := NULL; END;
  IF jsonb_typeof(r -> 'ps' -> 'rows') = 'array' THEN eng := r -> 'ps' -> 'rows'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(row ORDER BY row ->> 'site_code') FROM (
      SELECT jsonb_build_object(
        'site_id', s2.id, 'site_code', s2.site_code, 'site_name', s2.name, 'site_name_ar', s2.name_ar,
        'region_id', s2.region_id, 'project_phase', nullif(btrim(s2.project_phase), ''),
        'progress_pct', CASE WHEN jsonb_typeof(m.e -> 'progress_pct') = 'number' THEN (m.e ->> 'progress_pct')::numeric ELSE NULL END,
        'planned_pct', CASE WHEN jsonb_typeof(m.e -> 'planned_pct') = 'number' THEN (m.e ->> 'planned_pct')::numeric ELSE NULL END,
        'measured', m.e IS NOT NULL AND jsonb_typeof(m.e -> 'progress_pct') = 'number'
          AND ((jsonb_typeof(m.e -> 'activities') = 'array' AND jsonb_array_length(m.e -> 'activities') > 0)
            OR (jsonb_typeof(m.e -> 'activities') = 'object' AND m.e -> 'activities' <> '{}'::jsonb))) AS row
      FROM public.sites s2
      LEFT JOIN LATERAL (
        SELECT x AS e FROM jsonb_array_elements(eng) x
         WHERE x ->> 'key' IN (s2.id::text, s2.site_code) OR x ->> 'label' IN (s2.site_code, s2.name)
         LIMIT 1) m ON true
      WHERE s2.is_active AND s2.overall_status <> 'cancelled'
        AND (p_region IS NULL OR s2.region_id = p_region)
        AND (regs IS NULL OR s2.region_id = ANY(regs))
        AND ds <> 'none' AND (ds = '' OR s2.id::text = ANY(string_to_array(ds, ',')))
    ) q), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION pmo_reports_portfolio_json(p_region integer, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); v_max int; v_rows jsonb := '[]'::jsonb;
  v_n int := 0; v_m int := 0; v_psum numeric := 0; v_plsum numeric := 0; v_pln int := 0; v_ahead int := 0;
  v_p jsonb;
BEGIN
  PERFORM public.pmo_reports_require('enabled');
  v_max := coalesce((public.pmo_reports_cfg() ->> 'max_rows')::int, 100);
  FOR v_p IN SELECT value FROM jsonb_array_elements(public.pmo_progress_rows(p_region, v_as_of)) LOOP
    v_n := v_n + 1;
    IF coalesce((v_p ->> 'measured')::boolean, false) THEN
      v_m := v_m + 1;
      v_psum := v_psum + (v_p ->> 'progress_pct')::numeric;
      IF jsonb_typeof(v_p -> 'planned_pct') = 'number' THEN
        v_pln := v_pln + 1;
        v_plsum := v_plsum + (v_p ->> 'planned_pct')::numeric;
        IF (v_p ->> 'progress_pct')::numeric >= (v_p ->> 'planned_pct')::numeric THEN v_ahead := v_ahead + 1; END IF;
      END IF;
    END IF;
    IF jsonb_array_length(v_rows) < v_max THEN v_rows := v_rows || jsonb_build_array(v_p); END IF;
  END LOOP;
  RETURN jsonb_build_object('as_of', v_as_of, 'region_id', p_region, 'site_count', v_n, 'measured_count', v_m,
    'coverage_ratio', CASE WHEN v_n > 0 THEN round(v_m::numeric / v_n, 6) ELSE NULL END,
    'progress_pct', CASE WHEN v_m > 0 THEN round(v_psum / v_m, 3) ELSE NULL END,
    'planned_pct', CASE WHEN v_pln > 0 THEN round(v_plsum / v_pln, 3) ELSE NULL END,
    'ahead_pct', CASE WHEN v_pln > 0 THEN round(v_ahead::numeric / v_pln, 6) ELSE NULL END,
    'sites', v_rows, 'truncated', v_n > jsonb_array_length(v_rows), 'max_rows', v_max,
    'progress_sum', round(v_psum, 3), 'planned_sum', round(v_plsum, 3), 'planned_count', v_pln, 'ahead_count', v_ahead);
END $$;

CREATE OR REPLACE FUNCTION pmo_metric_value(p_key text, p_region integer, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); v_entry jsonb; v_kind text; v_pf jsonb;
  regs int[]; ds text; v_active int := 0; v_cancelled int := 0; v_with_phase int := 0; v_without int := 0; v_all int := 0;
  v_num numeric; v_den numeric; v_cov numeric; v_val numeric; v_drill int;
BEGIN
  PERFORM public.pmo_reports_require('enabled');
  SELECT x INTO v_entry FROM jsonb_array_elements(public.pmo_dictionary_items()) x
   WHERE x ->> 'key' = p_key AND coalesce((x ->> 'active')::boolean, false);
  IF v_entry IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  v_kind := v_entry ->> 'kind';
  IF v_kind = 'direct' AND p_key NOT IN ('sites_active', 'sites_cancelled', 'sites_with_phase', 'sites_without_progress') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This metric has no computation yet.'));
  END IF;
  IF v_kind = 'weighted' AND p_key NOT IN ('portfolio_progress', 'portfolio_planned', 'portfolio_ahead', 'metrics_coverage') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This metric has no computation yet.'));
  END IF;
  IF v_kind = 'direct' THEN
    regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
    ds := coalesce(current_setting('pmis.dash_sites', true), '');
    SELECT count(*) FILTER (WHERE s2.is_active AND s2.overall_status <> 'cancelled'),
           count(*) FILTER (WHERE s2.overall_status = 'cancelled'),
           count(*) FILTER (WHERE s2.is_active AND s2.overall_status <> 'cancelled' AND nullif(btrim(s2.project_phase), '') IS NOT NULL),
           count(*)
      INTO v_active, v_cancelled, v_with_phase, v_all
      FROM public.sites s2
     WHERE (p_region IS NULL OR s2.region_id = p_region)
       AND (regs IS NULL OR s2.region_id = ANY(regs))
       AND ds <> 'none' AND (ds = '' OR s2.id::text = ANY(string_to_array(ds, ',')));
    IF p_key = 'sites_without_progress' THEN
      SELECT count(*) INTO v_without FROM jsonb_array_elements(public.pmo_progress_rows(p_region, v_as_of)) x
       WHERE NOT coalesce((x ->> 'measured')::boolean, false);
    END IF;
    v_val := CASE p_key WHEN 'sites_active' THEN v_active WHEN 'sites_cancelled' THEN v_cancelled
             WHEN 'sites_with_phase' THEN v_with_phase WHEN 'sites_without_progress' THEN v_without END;
    v_den := CASE p_key WHEN 'sites_active' THEN v_all WHEN 'sites_cancelled' THEN v_all
             WHEN 'sites_with_phase' THEN v_active WHEN 'sites_without_progress' THEN v_active END;
    v_num := v_val;
    v_cov := CASE WHEN v_den > 0 THEN round(v_num / v_den, 6) ELSE NULL END;
    v_drill := v_val::int;
  ELSE
    v_pf := public.pmo_reports_portfolio_json(p_region, v_as_of);
    IF p_key = 'portfolio_progress' THEN
      v_val := (v_pf ->> 'progress_pct')::numeric; v_num := (v_pf ->> 'progress_sum')::numeric;
      v_den := (v_pf ->> 'measured_count')::numeric; v_drill := (v_pf ->> 'measured_count')::int;
    ELSIF p_key = 'portfolio_planned' THEN
      v_val := (v_pf ->> 'planned_pct')::numeric; v_num := (v_pf ->> 'planned_sum')::numeric;
      v_den := (v_pf ->> 'planned_count')::numeric; v_drill := (v_pf ->> 'planned_count')::int;
    ELSIF p_key = 'portfolio_ahead' THEN
      v_val := (v_pf ->> 'ahead_pct')::numeric; v_num := (v_pf ->> 'ahead_count')::numeric;
      v_den := (v_pf ->> 'planned_count')::numeric; v_drill := (v_pf ->> 'planned_count')::int;
    ELSE
      v_val := (v_pf ->> 'coverage_ratio')::numeric; v_num := (v_pf ->> 'measured_count')::numeric;
      v_den := (v_pf ->> 'site_count')::numeric; v_drill := (v_pf ->> 'site_count')::int;
    END IF;
    v_cov := CASE WHEN (v_pf ->> 'site_count')::int > 0 THEN (v_pf ->> 'coverage_ratio')::numeric ELSE NULL END;
    IF p_key = 'portfolio_planned' OR p_key = 'portfolio_ahead' THEN
      v_cov := CASE WHEN (v_pf ->> 'measured_count')::int > 0 THEN round((v_pf ->> 'planned_count')::numeric / (v_pf ->> 'measured_count')::numeric, 6) ELSE NULL END;
    END IF;
  END IF;
  -- A direct count of an empty scope is a truthful 0 (coverage stays NULL);
  -- only a weighted ratio is unavailable when its denominator is 0.
  IF coalesce(v_den, 0) = 0 THEN v_cov := NULL; IF v_kind <> 'direct' THEN v_val := NULL; END IF; END IF;
  RETURN jsonb_build_object('key', p_key, 'kind', v_kind, 'value', v_val, 'numerator', v_num, 'denominator', v_den,
    'coverage_ratio', v_cov, 'formula', v_entry ->> 'formula', 'inputs', v_entry -> 'inputs', 'unit', v_entry ->> 'unit',
    'as_of', v_as_of, 'drill_count', v_drill);
END $$;

CREATE OR REPLACE FUNCTION pmo_metric_drill(p_key text, p_region integer, p_as_of date, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); v_entry jsonb; v_kind text;
  v_lim int := least(greatest(coalesce(p_limit, coalesce((public.pmo_reports_cfg() ->> 'drill_limit')::int, 100)), 1), 500);
  regs int[]; ds text; v_count int; v_rows jsonb;
BEGIN
  PERFORM public.pmo_reports_require('enabled');
  SELECT x INTO v_entry FROM jsonb_array_elements(public.pmo_dictionary_items()) x
   WHERE x ->> 'key' = p_key AND coalesce((x ->> 'active')::boolean, false);
  IF v_entry IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  v_kind := v_entry ->> 'kind';
  IF p_key NOT IN ('sites_active', 'sites_cancelled', 'sites_with_phase', 'sites_without_progress',
                   'portfolio_progress', 'portfolio_planned', 'portfolio_ahead', 'metrics_coverage') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This metric has no computation yet.'));
  END IF;
  regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
  ds := coalesce(current_setting('pmis.dash_sites', true), '');
  WITH scoped AS (
    SELECT s2.id AS site_id, s2.site_code AS site_code, s2.name AS site_name, s2.name_ar AS site_name_ar,
           s2.region_id AS region_id, s2.is_active AS is_active, s2.overall_status AS overall_status,
           nullif(btrim(s2.project_phase), '') AS phase
      FROM public.sites s2
     WHERE (p_region IS NULL OR s2.region_id = p_region)
       AND (regs IS NULL OR s2.region_id = ANY(regs))
       AND ds <> 'none' AND (ds = '' OR s2.id::text = ANY(string_to_array(ds, ',')))
  ),
  prog_rows AS (
    -- one engine run for the whole drill, and none at all for a direct site count
    SELECT x AS p FROM jsonb_array_elements(
      CASE WHEN p_key IN ('sites_active', 'sites_cancelled', 'sites_with_phase') THEN '[]'::jsonb
           ELSE public.pmo_progress_rows(p_region, v_as_of) END) x
  ),
  prog AS (
    SELECT sc.site_id, sc.is_active, sc.overall_status, sc.phase,
           CASE WHEN p_key IN ('sites_active', 'sites_cancelled', 'sites_with_phase')
                THEN jsonb_build_object('site_id', sc.site_id, 'site_code', sc.site_code, 'site_name', sc.site_name,
                     'site_name_ar', sc.site_name_ar, 'region_id', sc.region_id, 'project_phase', sc.phase,
                     'progress_pct', NULL::numeric, 'planned_pct', NULL::numeric, 'measured', NULL::boolean)
                ELSE coalesce(pr.p, jsonb_build_object('site_id', sc.site_id, 'site_code', sc.site_code, 'site_name', sc.site_name,
                     'site_name_ar', sc.site_name_ar, 'region_id', sc.region_id, 'project_phase', sc.phase,
                     'progress_pct', NULL::numeric, 'planned_pct', NULL::numeric, 'measured', false)) END AS p
      FROM scoped sc
      LEFT JOIN prog_rows pr ON pr.p ->> 'site_id' = sc.site_id::text
  ),
  kept AS (
    SELECT p FROM prog
     WHERE CASE p_key
             WHEN 'sites_active' THEN is_active AND overall_status <> 'cancelled'
             WHEN 'sites_cancelled' THEN overall_status = 'cancelled'
             WHEN 'sites_with_phase' THEN is_active AND overall_status <> 'cancelled' AND phase IS NOT NULL
             WHEN 'sites_without_progress' THEN is_active AND overall_status <> 'cancelled' AND NOT coalesce((p ->> 'measured')::boolean, false)
             WHEN 'portfolio_progress' THEN is_active AND overall_status <> 'cancelled' AND coalesce((p ->> 'measured')::boolean, false)
             WHEN 'portfolio_planned' THEN is_active AND overall_status <> 'cancelled' AND coalesce((p ->> 'measured')::boolean, false) AND jsonb_typeof(p -> 'planned_pct') = 'number'
             WHEN 'portfolio_ahead' THEN is_active AND overall_status <> 'cancelled' AND coalesce((p ->> 'measured')::boolean, false) AND jsonb_typeof(p -> 'planned_pct') = 'number'
             WHEN 'metrics_coverage' THEN is_active AND overall_status <> 'cancelled'
             ELSE false END
  )
  -- the count is the whole set, so it matches the value of a direct count; the rows are capped.
  -- One statement: the CTE lives only inside it.
  SELECT (SELECT count(*) FROM kept),
         coalesce((SELECT jsonb_agg(p ORDER BY p ->> 'site_code')
                     FROM (SELECT p FROM kept ORDER BY p ->> 'site_code' LIMIT v_lim) q), '[]'::jsonb)
    INTO v_count, v_rows;
  RETURN jsonb_build_object('key', p_key, 'kind', v_kind, 'count', v_count, 'rows', v_rows, 'as_of', v_as_of);
END $$;

-- The OData allowlist seam: when the odata.datasets setting of #3849 exists (bi_odata_cfg()), the dataset must be listed
-- there; until then every dataset serves under the feed gate. A shape the seam does not recognise, or a failing read,
-- serves under the gate rather than refusing a dataset the feed already allowed.
CREATE OR REPLACE FUNCTION pmo_odata_allowed(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.bi_odata_cfg()') IS NULL THEN RETURN true; END IF;
  BEGIN
    RETURN coalesce((public.bi_odata_cfg() -> 'datasets') ? p_key, true);
  EXCEPTION WHEN OTHERS THEN RETURN true; END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_reports_normalize(jsonb,boolean)', 'pmo_reports_cfg()', 'pmo_reports_state()', 'admin_set_pmo_reports(jsonb,text,integer)',
      'pmo_metrics_json()', 'admin_set_pmo_metric(text,jsonb,text,integer)', 'admin_delete_pmo_metric(text,text,integer)',
      'pmo_report_schedules_json()', 'pmo_report_schedule_save(jsonb)', 'pmo_report_schedule_delete(uuid)', 'pmo_report_schedule_mark(uuid,uuid,text)',
      'pmo_report_schedules_due_unattended()', 'pmo_report_run_record(uuid,uuid,text,jsonb,text)', 'pmo_report_run_finish(uuid,text,jsonb,text)',
      'pmo_report_runs_json()', 'pmo_report_run_get(uuid)', 'pmo_in_scope_site(uuid,integer)', 'pmo_site_progress(uuid,date)', 'pmo_progress_rows(integer,date)',
      'pmo_metric_value(text,integer,date)', 'pmo_metric_drill(text,integer,date,integer)', 'pmo_reports_portfolio_json(integer,date)', 'pmo_odata_allowed(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_reports_state(), admin_set_pmo_reports(jsonb, text, integer), pmo_metrics_json(),
      admin_set_pmo_metric(text, jsonb, text, integer), admin_delete_pmo_metric(text, text, integer),
      pmo_report_schedules_json(), pmo_report_schedule_save(jsonb), pmo_report_schedule_delete(uuid),
      pmo_report_schedule_mark(uuid, uuid, text), pmo_report_schedules_due_unattended(),
      pmo_report_run_record(uuid, uuid, text, jsonb, text), pmo_report_run_finish(uuid, text, jsonb, text),
      pmo_report_runs_json(), pmo_report_run_get(uuid),
      pmo_metric_value(text, integer, date), pmo_metric_drill(text, integer, date, integer),
      pmo_reports_portfolio_json(integer, date), pmo_odata_allowed(text) TO pmis_app;
    REVOKE ALL ON FUNCTION pmo_reports_normalize(jsonb, boolean), pmo_reports_cfg(), pmo_in_scope_site(uuid, integer),
      pmo_site_progress(uuid, date), pmo_progress_rows(integer, date) FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_reports_applied', 'workflow', NULL,
        jsonb_build_object('setting', jsonb_build_array('pmo.reports', 'pmo.metrics_dictionary', 'pmo.report_schedules'),
          'table', 'pmo_report_runs',
          'read', jsonb_build_array('pmo_metrics_json', 'pmo_metric_value', 'pmo_metric_drill', 'pmo_reports_portfolio_json', 'pmo_report_schedules_json', 'pmo_report_runs_json', 'pmo_report_run_get'),
          'write', jsonb_build_array('admin_set_pmo_reports', 'admin_set_pmo_metric', 'admin_delete_pmo_metric', 'pmo_report_schedule_save', 'pmo_report_schedule_delete', 'pmo_report_schedule_mark', 'pmo_report_run_record', 'pmo_report_run_finish'),
          'audit', jsonb_build_array('pmo_reports_update', 'pmo_metric_save', 'pmo_metric_delete', 'pmo_report_schedule_save', 'pmo_report_schedule_delete')),
        'PMO-09 reports (migration 9649): metrics dictionary, OData v4 datasets and scheduled reports; outputs only.');

-- Engine unification (package C): the pmo.metrics_dictionary setting is a
-- MIGRATED ADAPTER/CONSUMER. The dictionary tables of #3913
-- (pmo_metric_definitions + pmo_metric_inputs, migration 9645) are the
-- single source; when they are present this migration (9649, later, binding
-- order #3913 first) reconciles any setting-only seeded definition into the
-- tables once at apply time, reads items from the tables, and every admin
-- write goes to the tables first with the setting regenerated as a mirror
-- for older readers. Drill, OData and scheduling consume the same items.
-- Without #3913 the setting remains the fallback so this PR stands alone.
DO $$
BEGIN
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                    AND column_name = 'definition_en') THEN
    INSERT INTO public.pmo_metric_definitions
      (key, name_en, name_ar, definition_en, definition_ar, formula, unit, scope, recomputable, kind, source, drill, active)
    SELECT x ->> 'key', x ->> 'title_en', x ->> 'title_ar', x ->> 'definition_en', x ->> 'definition_ar',
           x ->> 'formula', x ->> 'unit', 'all', true, x ->> 'kind', x ->> 'source', x ->> 'drill',
           coalesce((x ->> 'active')::boolean, true)
      FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) x
     WHERE s.key = 'pmo.metrics_dictionary'
    ON CONFLICT (key) DO NOTHING;
    INSERT INTO public.pmo_metric_inputs (metric_key, name, source)
    SELECT x ->> 'key', i ->> 'name', i ->> 'source'
      FROM public.settings s, jsonb_array_elements(coalesce(s.value -> 'items', '[]'::jsonb)) x,
           jsonb_array_elements(coalesce(x -> 'inputs', '[]'::jsonb)) i
     WHERE s.key = 'pmo.metrics_dictionary'
       AND EXISTS (SELECT 1 FROM public.pmo_metric_definitions d WHERE d.key = x ->> 'key')
    ON CONFLICT (metric_key, name) DO NOTHING;
  END IF;
END $$;
-- Items in the adapter shape, from the dictionary tables when present.
CREATE OR REPLACE FUNCTION public.pmo_dictionary_items() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                    AND column_name = 'definition_en') THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', d.key, 'title_en', d.name_en, 'title_ar', d.name_ar,
        'definition_en', d.definition_en, 'definition_ar', d.definition_ar,
        'kind', d.kind, 'formula', d.formula, 'source', d.source, 'drill', d.drill,
        'unit', d.unit, 'active', d.active, 'row_version', d.row_version,
        'inputs', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'source', i.source) ORDER BY i.name)
                              FROM public.pmo_metric_inputs i WHERE i.metric_key = d.key), '[]'::jsonb))
        ORDER BY d.key), '[]'::jsonb)
      FROM public.pmo_metric_definitions d WHERE d.definition_en IS NOT NULL AND d.kind IN ('direct','weighted') $q$ INTO items;
    IF items IS NOT NULL AND jsonb_array_length(items) > 0 THEN RETURN items; END IF;
  END IF;
  SELECT coalesce(s.value -> 'items', '[]'::jsonb) INTO items
    FROM public.settings s WHERE s.key = 'pmo.metrics_dictionary';
  RETURN coalesce(items, '[]'::jsonb);
END $$;
-- The read door now serves the dictionary tables through the adapter shape.
CREATE OR REPLACE FUNCTION public.pmo_metrics_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.metrics_dictionary';
  RETURN jsonb_build_object('items', public.pmo_dictionary_items(),
    'source', CASE WHEN to_regclass('public.pmo_metric_definitions') IS NULL THEN 'setting' ELSE 'dictionary_tables' END,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.metrics_dictionary'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
-- Tables-first mirror regeneration (architecture priority 2). The name is
-- kept for any existing caller, but the direction is inverted: the dictionary
-- tables are the single source and the pmo.metrics_dictionary setting is
-- regenerated FROM them. Nothing writes the setting first and copies it back
-- into the tables any more. p_key is accepted and ignored: the whole mirror
-- is regenerated, so it can never drift from the tables.
CREATE OR REPLACE FUNCTION public.pmo_dictionary_sync_from_setting(p_key text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regclass('public.pmo_metric_definitions') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                       AND column_name = 'definition_en') THEN RETURN; END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.metrics_dictionary', '{"items": []}'::jsonb,
          'PMO reports (9649): mirror of the metrics dictionary tables (9645), regenerated tables-first.', now())
  ON CONFLICT (key) DO NOTHING;
  UPDATE public.settings
     SET value = jsonb_build_object('items', public.pmo_dictionary_items()),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'pmo.metrics_dictionary';
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_dictionary_items()', 'pmo_dictionary_sync_from_setting(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_dictionary_items() TO pmis_app';
  END IF;
  -- The sync door writes the guarded setting mirror, so it must run as the
  -- sham definer the settings guard recognises (8853), not the pmis alias.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.pmo_dictionary_sync_from_setting(text) OWNER TO sham_definer';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_dictionary_items() TO sham_definer';
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metrics_adapter_applied', 'workflow', NULL,
  jsonb_build_object('single_source', 'pmo_metric_definitions+pmo_metric_inputs',
    'adapter', 'pmo.metrics_dictionary setting', 'consumers', jsonb_build_array('drill','odata','scheduling','bi')),
  'Engine unification package C: setting becomes migrated adapter of the dictionary tables (migration 9649).');

-- Full-settings enforcement (engine completeness): the pmo.reports switches
-- and limits govern every consumer; coverage/value are NULL (never a fake 0)
-- when the denominator is 0; run retention is a job-only purge door.
CREATE OR REPLACE FUNCTION public.pmo_reports_require(p_switch text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.pmo_reports_cfg() ->> 'enabled')::boolean, true)
     OR NOT coalesce((public.pmo_reports_cfg() ->> p_switch)::boolean, true) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'PMO reports are switched off in Settings.'));
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.pmo_odata_allowed(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.pmo_reports_cfg() ->> 'enabled')::boolean, true)
     OR NOT coalesce((public.pmo_reports_cfg() ->> 'odata_enabled')::boolean, true) THEN RETURN false; END IF;
  IF to_regprocedure('public.bi_odata_cfg()') IS NULL THEN RETURN true; END IF;
  BEGIN
    RETURN coalesce((public.bi_odata_cfg() -> 'datasets') ? p_key, true);
  EXCEPTION WHEN OTHERS THEN RETURN true; END;
END $$;
CREATE OR REPLACE FUNCTION public.pmo_report_runs_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days int := coalesce((public.pmo_reports_cfg() ->> 'run_retention_days')::int, 365); n bigint;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501', DETAIL = 'The PMO report run purge runs only as a background job.';
  END IF;
  DELETE FROM public.pmo_report_runs WHERE started_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_reports_require(text)','pmo_report_runs_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_reports_require(text), pmo_report_runs_purge() TO pmis_app';
  END IF;
END $$;

-- Value-path unification: ONE value door for every consumer (dashboard/API,
-- BI/OData, scheduled runs, Report Center). Computable metrics compute live
-- (pmo_metric_value); every other active definition reads its stored value
-- from the dictionary tables (pmo_metric_values, contributed through
-- pmo_metric_value_record / pmo_metrics_compute) when those tables are
-- present. The answer always names its source (value_source live_compute or
-- stored) and an unavailable value is NULL with a reason, never a fake 0.
-- The portfolio aggregation of this migration is pmo_reports_portfolio_json
-- (region, as_of); the name pmo_portfolio_json belongs to the portfolio
-- record door (uuid, uuid) of the foundation bundle, so the two never
-- overload-collide at merge time.
CREATE OR REPLACE FUNCTION public.pmo_dictionary_stored_items() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb := '[]'::jsonb;
BEGIN
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_definitions'
                    AND column_name = 'definition_en') THEN
    EXECUTE $q$
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'key', d.key, 'title_en', d.name_en, 'title_ar', coalesce(d.name_ar, d.name_en),
        'definition_en', coalesce(d.definition_en, d.formula),
        'definition_ar', coalesce(d.definition_ar, d.definition_en, d.formula),
        'kind', d.kind, 'formula', d.formula, 'source', d.source, 'drill', d.drill,
        'unit', d.unit, 'active', d.active, 'row_version', d.row_version,
        'value_source', 'stored',
        'inputs', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'source', i.source) ORDER BY i.name)
                              FROM public.pmo_metric_inputs i WHERE i.metric_key = d.key), '[]'::jsonb))
        ORDER BY d.key), '[]'::jsonb)
      FROM public.pmo_metric_definitions d
      WHERE d.kind NOT IN ('direct', 'weighted') OR d.definition_en IS NULL $q$ INTO items;
  END IF;
  RETURN coalesce(items, '[]'::jsonb);
END $$;
-- The dictionary read now also carries the stored-value definitions, so the
-- admin screen lists the whole dictionary while `items` stays the reportable
-- (live-computable) subset existing consumers iterate.
CREATE OR REPLACE FUNCTION public.pmo_metrics_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.metrics_dictionary';
  RETURN jsonb_build_object('items', public.pmo_dictionary_items(),
    'stored_items', public.pmo_dictionary_stored_items(),
    'value_door', 'pmo_metric_value_unified',
    'source', CASE WHEN to_regclass('public.pmo_metric_definitions') IS NULL THEN 'setting' ELSE 'dictionary_tables' END,
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.metrics_dictionary'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;
CREATE OR REPLACE FUNCTION public.pmo_metric_value_unified(p_key text, p_region integer, p_as_of date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_as_of date := coalesce(p_as_of, CURRENT_DATE); v_entry jsonb; v_live jsonb; v_def jsonb; v_row jsonb; regs int[];
BEGIN
  PERFORM public.pmo_reports_require('enabled');
  IF p_key IN ('sites_active','sites_cancelled','sites_with_phase','sites_without_progress',
               'portfolio_progress','portfolio_planned','portfolio_ahead','metrics_coverage') THEN
    v_live := public.pmo_metric_value(p_key, p_region, v_as_of);
    RETURN v_live || jsonb_build_object(
      'value_source', 'live_compute',
      'status', CASE WHEN v_live -> 'value' = 'null'::jsonb THEN 'unavailable' ELSE 'available' END,
      'unavailable_reason', CASE WHEN v_live -> 'value' = 'null'::jsonb
        THEN 'No measured denominator in scope for this metric.' ELSE NULL END,
      'ref_date', v_as_of);
  END IF;
  SELECT x INTO v_entry FROM jsonb_array_elements(public.pmo_dictionary_items()) x
   WHERE x ->> 'key' = p_key AND coalesce((x ->> 'active')::boolean, false);
  IF to_regclass('public.pmo_metric_definitions') IS NOT NULL
     AND to_regclass('public.pmo_metric_values') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_metric_values'
                    AND column_name IN ('region_id', 'status')
                  GROUP BY table_name HAVING count(*) = 2) THEN
    regs := public.wf_actor_regions('dashboard', 'view'::"PermissionAction");
    EXECUTE $q$ SELECT to_jsonb(d) FROM public.pmo_metric_definitions d WHERE d.key = $1 $q$
      INTO v_def USING p_key;
    IF v_def IS NOT NULL AND NOT coalesce((v_def ->> 'active')::boolean, true) AND v_entry IS NULL THEN
      PERFORM public.wf_err('not_found');
    END IF;
    IF v_def IS NOT NULL THEN
      EXECUTE $q$
        SELECT jsonb_build_object('value', mv.value, 'status', mv.status,
                 'unavailable_reason', mv.unavailable_reason,
                 'coverage_num', mv.coverage_num, 'coverage_den', mv.coverage_den,
                 'ref_date', mv.ref_date, 'computed_at', mv.computed_at,
                 'contributor', mv.contributor, 'definition_version', mv.definition_version)
          FROM public.pmo_metric_values mv
         WHERE mv.scope_key = 'all' AND mv.metric_key = $1 AND mv.ref_date <= $2
           AND (($4::int[] IS NULL AND (mv.region_id IS NULL OR mv.region_id = $3))
                OR ($4::int[] IS NOT NULL AND mv.region_id = $3 AND $3 = ANY($4)))
         ORDER BY mv.ref_date DESC, (mv.region_id IS NOT NULL) DESC, mv.computed_at DESC
         LIMIT 1 $q$ INTO v_row USING p_key, v_as_of, p_region, regs;
      RETURN jsonb_build_object(
        'key', p_key, 'kind', coalesce(v_def ->> 'kind', 'derived'),
        'value', CASE WHEN v_row IS NULL OR v_row ->> 'status' = 'unavailable' THEN NULL
                      ELSE (v_row ->> 'value')::numeric END,
        'numerator', (v_row ->> 'coverage_num')::numeric,
        'denominator', (v_row ->> 'coverage_den')::numeric,
        'coverage_ratio', CASE WHEN (v_row ->> 'coverage_den')::numeric > 0
          THEN round((v_row ->> 'coverage_num')::numeric / (v_row ->> 'coverage_den')::numeric, 6) ELSE NULL END,
        'formula', v_def ->> 'formula',
        'inputs', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i ->> 'name', 'source', i ->> 'source'))
                              FROM jsonb_array_elements(coalesce(
                                (SELECT x -> 'inputs' FROM jsonb_array_elements(public.pmo_dictionary_stored_items()) x
                                  WHERE x ->> 'key' = p_key), '[]'::jsonb)) i), '[]'::jsonb),
        'unit', v_def ->> 'unit', 'as_of', v_as_of,
        'ref_date', v_row -> 'ref_date', 'drill_count', 0,
        'value_source', 'stored',
        'status', CASE WHEN v_row IS NULL THEN 'unavailable' ELSE v_row ->> 'status' END,
        'unavailable_reason', CASE WHEN v_row IS NULL THEN 'No stored value for this metric yet.'
                                   ELSE v_row ->> 'unavailable_reason' END,
        'contributor', v_row -> 'contributor', 'computed_at', v_row -> 'computed_at');
    END IF;
  END IF;
  IF v_entry IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object(
    'key', p_key, 'kind', v_entry ->> 'kind', 'value', NULL,
    'numerator', NULL, 'denominator', NULL, 'coverage_ratio', NULL,
    'formula', v_entry ->> 'formula', 'inputs', v_entry -> 'inputs',
    'unit', v_entry ->> 'unit', 'as_of', v_as_of, 'ref_date', NULL, 'drill_count', 0,
    'value_source', 'stored', 'status', 'unavailable',
    'unavailable_reason', 'No stored value for this metric yet.');
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_dictionary_stored_items()', 'pmo_metric_value_unified(text,integer,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_dictionary_stored_items(), pmo_metric_value_unified(text,integer,date) TO pmis_app';
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metric_value_unified_applied', 'workflow', NULL,
  jsonb_build_object('value_door', 'pmo_metric_value_unified',
    'live_compute', jsonb_build_array('sites_active','sites_cancelled','sites_with_phase','sites_without_progress','portfolio_progress','portfolio_planned','portfolio_ahead','metrics_coverage'),
    'stored', 'pmo_metric_values (scope all, latest ref_date on or before as_of)',
    'portfolio_aggregation', 'pmo_reports_portfolio_json(integer,date)'),
  'One value door for every consumer; source named, unavailable is NULL with a reason (migration 9649).');

-- Tables-first finish: with 9645 present, the setting mirror is regenerated
-- from the dictionary tables at apply time, so the seeded setting copy above
-- can never shadow a table definition an admin already edited.
SELECT public.pmo_dictionary_sync_from_setting();
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metrics_tables_first_applied', 'workflow', NULL,
  jsonb_build_object('single_source', 'pmo_metric_definitions+pmo_metric_inputs',
    'mirror', 'pmo.metrics_dictionary setting, regenerated from the tables',
    'binding_order', '#3913 (9645) before #3874 (9649)'),
  'Architecture priority 2: metrics writing is tables-first (migration 9649).');
