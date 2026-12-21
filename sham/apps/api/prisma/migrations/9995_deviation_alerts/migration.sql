-- 9995_deviation_alerts: DIRECT-ACT-49 on the existing engines only.
-- Mirror: pmis/db/sql/9995_deviation_alerts.sql (kept identical).
--
-- Deviation/exception alerts already evaluate in the one alert-rules engine
-- (0342 + 0900 report/PMO kinds, pending + cooldown + hit log) and deliver
-- through the one notifications engine. This migration closes the
-- activation gaps without a parallel engine: every deviation rule carries
-- an explicit project scope (enforced server/database side, never a free
-- text scope), a link to the exception report in the Report Center, and a
-- central notification-matrix type (channels are chosen only by the
-- matrix; channel credentials stay sealed in the matrix/channel store and
-- are never entered on, or returned by, the alert rule). Test-alert
-- outcome is recorded, and a rule can be deleted from Settings (audited).
-- Activation is admin data entry only: no server environment, no extra code.
-- The 0900 engine itself is project-scoped here: no project_id, no fire;
-- threshold, PMO metric (pmo_metrics_get 'project:<uuid>'), gate-due and
-- benefits-review-due measurements, pending/cooldown targets and the
-- exception-report link all carry the one explicit project.
-- Additive. SAFE TO REPEAT.

ALTER TABLE public.alert_rules
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS exception_report_key text NOT NULL DEFAULT 'exception',
  ADD COLUMN IF NOT EXISTS notification_type text NOT NULL DEFAULT 'alert_rule',
  ADD COLUMN IF NOT EXISTS last_test_status text,
  ADD COLUMN IF NOT EXISTS last_test_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_test_detail text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_exception_key_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_exception_key_ck
      CHECK (exception_report_key ~ '^[a-z][a-z0-9_-]{1,60}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_notification_type_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_notification_type_ck
      CHECK (notification_type ~ '^[a-z][a-z0-9_.-]{1,80}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alert_rules_last_test_ck') THEN
    ALTER TABLE public.alert_rules
      ADD CONSTRAINT alert_rules_last_test_ck
      CHECK (last_test_status IS NULL OR last_test_status IN ('ok', 'blocked', 'failed'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS alert_rules_project_idx
  ON public.alert_rules (project_id) WHERE project_id IS NOT NULL;

-- True for the deviation kinds whose scope must be one explicit project.
CREATE OR REPLACE FUNCTION public.deviation_alert_kind(p_kind text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT p_kind IN ('report_threshold', 'pmo_evm_variance', 'pmo_risk_threshold',
                    'pmo_gate_due', 'pmo_benefits_review_due',
                    'pmo_budget_overrun', 'pmo_capacity_crisis')
$$;

-- Admin save of the explicit project scope + exception-report link +
-- central-matrix type for one deviation rule. The project must exist;
-- the exception report key is the Report Center exception template.
CREATE OR REPLACE FUNCTION public.deviation_alert_settings_save(p_rule_id uuid,
  p_project_id uuid, p_exception_report_key text, p_notification_type text,
  p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE; v_exists boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.deviation_alert_kind(r.kind) AND p_project_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A deviation alert needs one explicit project scope.'));
  END IF;
  IF p_project_id IS NOT NULL AND to_regclass('public.projects') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.projects WHERE id = $1)'
      INTO v_exists USING p_project_id;
    IF NOT v_exists THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
        'The project scope does not exist.'));
    END IF;
  END IF;
  IF COALESCE(p_exception_report_key, '') !~ '^[a-z][a-z0-9_-]{1,60}$'
     OR COALESCE(p_notification_type, '') !~ '^[a-z][a-z0-9_.-]{1,80}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'exception_report_key and notification_type are required keys.'));
  END IF;
  UPDATE public.alert_rules SET
    project_id = p_project_id,
    exception_report_key = p_exception_report_key,
    notification_type = p_notification_type,
    link = '/reports/library?report=' || p_exception_report_key
           || CASE WHEN p_project_id IS NULL THEN ''
                   ELSE '&project_id=' || p_project_id::text END,
    version = version + 1, updated_at = now(), updated_by = public.app_actor()
  WHERE id = p_rule_id RETURNING * INTO r;
  PERFORM public.log_audit_write('deviation_alert_settings_save', 'alert_rule', r.id::text,
    NULL, jsonb_build_object('code', r.code, 'kind', r.kind, 'project_id', r.project_id,
      'exception_report_key', r.exception_report_key,
      'notification_type', r.notification_type, 'link', r.link), btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'kind', r.kind,
    'project_id', r.project_id, 'exception_report_key', r.exception_report_key,
    'notification_type', r.notification_type, 'link', r.link, 'enabled', r.enabled,
    'version', r.version);
END $$;

-- Scope read for the screen/test: explicit project, exception link and the
-- matrix type only. No channel credential is ever returned.
CREATE OR REPLACE FUNCTION public.deviation_alert_scope_json(p_rule_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'kind', r.kind,
    'enabled', r.enabled, 'project_id', r.project_id,
    'exception_report_key', r.exception_report_key,
    'notification_type', r.notification_type, 'link', r.link,
    'last_test_status', r.last_test_status, 'last_test_at', r.last_test_at,
    'last_test_detail', r.last_test_detail, 'version', r.version);
END $$;

-- Test-alert outcome record (the API routes through the central matrix
-- only and passes the classified result; no secret in the detail).
CREATE OR REPLACE FUNCTION public.deviation_alert_test_record(p_rule_id uuid,
  p_status text, p_detail text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('ok', 'blocked', 'failed') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.alert_rules SET
    last_test_status = p_status, last_test_at = now(),
    last_test_detail = left(p_detail, 500),
    updated_at = now(), updated_by = public.app_actor()
  WHERE id = p_rule_id RETURNING * INTO r;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('deviation_alert_tested', 'alert_rule', r.id::text, NULL,
    jsonb_build_object('code', r.code, 'test_status', p_status), btrim(p_reason));
  RETURN public.deviation_alert_scope_json(p_rule_id);
END $$;

-- Delete button: removes the rule (its fire dedupe rows cascade), audited.
CREATE OR REPLACE FUNCTION public.deviation_alert_delete(p_rule_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.alert_rules%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.alert_rules WHERE id = p_rule_id FOR UPDATE;
  IF r.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  DELETE FROM public.alert_rules WHERE id = p_rule_id;
  PERFORM public.log_audit_write('deviation_alert_delete', 'alert_rule', r.id::text,
    jsonb_build_object('code', r.code, 'kind', r.kind, 'project_id', r.project_id),
    NULL, btrim(p_reason));
  RETURN jsonb_build_object('id', r.id, 'code', r.code, 'deleted', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'deviation_alert_kind(text)',
      'deviation_alert_settings_save(uuid,uuid,text,text,text)',
      'deviation_alert_scope_json(uuid)',
      'deviation_alert_test_record(uuid,text,text,text)',
      'deviation_alert_delete(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION
      deviation_alert_settings_save(uuid, uuid, text, text, text),
      deviation_alert_scope_json(uuid),
      deviation_alert_test_record(uuid, text, text, text),
      deviation_alert_delete(uuid, text) TO pmis_app;
  END IF;
END $$;


-- Engine scope (0900): a deviation rule fires only for its explicit
-- project. No project_id means no measurement, no pending clock, no hit
-- and no notification (the skip is logged, reason missing_project_scope).
-- Every measurement is filtered to that one project, the pending/cooldown
-- target and the notification dedupe target carry the project, and the
-- link is the exception report of that project. A rule scoped to project
-- A can therefore never measure, pend, cool down, link to or notify for
-- project B, and re-scoping a rule drops its stale pending clock.

CREATE OR REPLACE FUNCTION public.deviation_alert_link(p_rule public.alert_rules) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '/reports/library?report='
         || coalesce(nullif(btrim(p_rule.exception_report_key), ''), 'exception')
         || '&project_id=' || p_rule.project_id::text
$$;

CREATE OR REPLACE FUNCTION public.deviation_alert_target(p_rule public.alert_rules, p_suffix text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT 'project:' || p_rule.project_id::text || ':' || p_suffix
$$;

-- Project-filtered threshold measurement: count only the source rows of
-- the one project (a project_id column, the projects row itself, rows of
-- the project's sites, or a data.project_id). A source that cannot be
-- scoped to a project measures NULL and never fires -- never a count of
-- every project.
CREATE OR REPLACE FUNCTION public.report_threshold_measure(p_source text, p_metric text, p_project_id uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tbl text; v bigint; cond text;
BEGIN
  IF p_project_id IS NULL THEN RETURN NULL; END IF;
  IF p_metric <> 'count' OR p_source IS NULL OR btrim(p_source) = '' THEN RETURN NULL; END IF;
  tbl := regexp_replace(btrim(p_source), '^src_', '');
  IF tbl !~ '^[a-z][a-z0-9_]{0,59}$' OR to_regclass('public.' || tbl) IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'project_id') THEN
    cond := 'project_id::text = $1::text';
  ELSIF tbl = 'projects' THEN
    cond := 'id = $1';
  ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'site_id') THEN
    cond := 'site_id IN (SELECT id FROM public.sites WHERE project_id = $1)';
  ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'data') THEN
    cond := 'data ->> ''project_id'' = $1::text';
  ELSE
    RETURN NULL;
  END IF;
  EXECUTE format('SELECT count(*) FROM public.%I WHERE %s', tbl, cond) INTO v USING p_project_id;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  -- any failure to measure means no fire, never a wrong number
  RETURN NULL;
END $$;

-- The unscoped two-argument measure is closed: without an explicit
-- project there is no deviation measurement at all.
CREATE OR REPLACE FUNCTION public.report_threshold_measure(p_source text, p_metric text) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NULL::numeric
$$;

CREATE OR REPLACE FUNCTION public.report_threshold_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE measured numeric; tgt text; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
BEGIN
  IF p_rule.project_id IS NULL THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id;
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'missing_project_scope');
    RETURN 0;
  END IF;
  tgt := public.deviation_alert_target(p_rule, coalesce(p_rule.params ->> 'source', 'report'));
  DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target <> tgt;
  measured := public.report_threshold_measure(p_rule.params ->> 'source',
    coalesce(p_rule.params ->> 'metric', 'count'), p_rule.project_id);
  IF measured IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', measured, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, measured, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(replace(p_rule.title_en, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', coalesce(p_rule.params ->> 'source', 'report')), '{{project_id}}', p_rule.project_id::text);
  t_ar := replace(replace(replace(replace(p_rule.title_ar, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', coalesce(p_rule.params ->> 'source', 'report')), '{{project_id}}', p_rule.project_id::text);
  b_en := replace(replace(replace(replace(p_rule.body_en, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', coalesce(p_rule.params ->> 'source', 'report')), '{{project_id}}', p_rule.project_id::text);
  b_ar := replace(replace(replace(replace(p_rule.body_ar, '{{value}}', measured::text), '{{metric}}', coalesce(p_rule.params ->> 'metric', 'count')), '{{source}}', coalesce(p_rule.params ->> 'source', 'report')), '{{project_id}}', p_rule.project_id::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    public.deviation_alert_link(p_rule), 'reports');
  RETURN fired;
END $$;

-- One PMO metric rule: the value is read through pmo_metrics_get for the
-- explicit project scope only ('project:<uuid>'); a value stored for any
-- other scope is never read, and a returned row that does not name this
-- project is refused.
CREATE OR REPLACE FUNCTION public.report_pmo_metric_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE measured numeric; tgt text; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
DECLARE scope_key text; got jsonb;
BEGIN
  IF p_rule.project_id IS NULL THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id;
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'missing_project_scope');
    RETURN 0;
  END IF;
  scope_key := 'project:' || p_rule.project_id::text;
  tgt := public.deviation_alert_target(p_rule, coalesce(p_rule.params ->> 'metric', 'metric'));
  DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target <> tgt;
  IF to_regclass('public.pmo_metric_definitions') IS NULL
     OR to_regprocedure('public.pmo_metrics_get(text,text,date)') IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  BEGIN
    EXECUTE 'SELECT public.pmo_metrics_get($1, $2, $3)'
      INTO got USING scope_key, p_rule.params ->> 'metric', p_day;
  EXCEPTION WHEN OTHERS THEN
    -- no stored value for this project, indicator and date: log the skip,
    -- never fall back to another scope and never abort the daily job
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END;
  IF got IS NULL OR got ->> 'scope_key' <> scope_key
     OR got ->> 'project_id' IS DISTINCT FROM p_rule.project_id::text THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  measured := (got ->> 'value')::numeric;
  IF measured IS NULL THEN
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'no_value_today');
    RETURN 0;
  END IF;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', measured, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, measured, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(replace(p_rule.title_en, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', scope_key), '{{project_id}}', p_rule.project_id::text);
  t_ar := replace(replace(replace(replace(p_rule.title_ar, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', scope_key), '{{project_id}}', p_rule.project_id::text);
  b_en := replace(replace(replace(replace(p_rule.body_en, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', scope_key), '{{project_id}}', p_rule.project_id::text);
  b_ar := replace(replace(replace(replace(p_rule.body_ar, '{{value}}', measured::text), '{{metric}}', p_rule.params ->> 'metric'), '{{scope}}', scope_key), '{{project_id}}', p_rule.project_id::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    public.deviation_alert_link(p_rule), 'reports');
  RETURN fired;
END $$;

-- One gate-due rule: only the gates of the explicit project count -- its
-- own gate due dates and its sites' gate due dates (pmo_gate_due_dates),
-- or a landed pmo_gates table filtered the same way. A gate source that
-- cannot be scoped to the project is awaiting_source, never a count of
-- every project's gates.
CREATE OR REPLACE FUNCTION public.report_pmo_gate_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE due_col text; cnt bigint := 0; win int; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
DECLARE tgt text; cond text;
BEGIN
  IF p_rule.project_id IS NULL THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id;
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'missing_project_scope');
    RETURN 0;
  END IF;
  tgt := public.deviation_alert_target(p_rule, 'gates');
  DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target <> tgt;
  win := coalesce((p_rule.params ->> 'window_days')::int, 7);
  IF to_regclass('public.pmo_gate_due_dates') IS NOT NULL THEN
    SELECT count(*) INTO cnt FROM public.pmo_gate_due_dates g
     WHERE g.due_date <= p_day + make_interval(days => win)
       AND g.status <> 'closed'
       AND ((g.subject_kind = 'project' AND g.subject_id = p_rule.project_id)
            OR (g.subject_kind = 'site' AND g.subject_id IN
                  (SELECT id FROM public.sites WHERE project_id = p_rule.project_id)));
  ELSIF to_regclass('public.pmo_gates') IS NOT NULL THEN
    SELECT c.column_name INTO due_col FROM information_schema.columns c
      WHERE c.table_schema = 'public' AND c.table_name = 'pmo_gates'
        AND c.column_name IN ('due_date', 'gate_date', 'planned_date', 'target_date')
      ORDER BY array_position(ARRAY['due_date', 'gate_date', 'planned_date', 'target_date'], c.column_name) LIMIT 1;
    IF due_col IS NULL THEN
      PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
      RETURN 0;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'pmo_gates' AND column_name = 'project_id') THEN
      cond := 'project_id::text = $2::text';
    ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'pmo_gates' AND column_name = 'subject_id') THEN
      cond := '((subject_kind = ''project'' AND subject_id = $2) OR (subject_kind = ''site'' AND subject_id IN (SELECT id FROM public.sites WHERE project_id = $2)))';
    ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'pmo_gates' AND column_name = 'site_id') THEN
      cond := 'site_id IN (SELECT id FROM public.sites WHERE project_id = $2)';
    ELSE
      PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
      RETURN 0;
    END IF;
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.pmo_gates WHERE %I <= $1 AND %I IS NOT NULL AND %s'
        || CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pmo_gates' AND column_name = 'status')
                THEN ' AND (status IS NULL OR status NOT IN (''completed'', ''passed'', ''done'', ''closed''))' ELSE '' END,
        due_col, due_col, cond) INTO cnt USING p_day + make_interval(days => win), p_rule.project_id;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
      RETURN 0;
    END;
  ELSE
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', cnt, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, cnt, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(p_rule.title_en, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  t_ar := replace(replace(replace(p_rule.title_ar, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  b_en := replace(replace(replace(p_rule.body_en, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  b_ar := replace(replace(replace(p_rule.body_ar, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    public.deviation_alert_link(p_rule), 'reports');
  RETURN fired;
END $$;

-- One benefits-review-due rule: only the benefit reviews of the explicit
-- project count -- a landed pmo_benefit_reviews table filtered to the
-- project, else the benefit_reviews register through its site's project
-- (or an explicit data.project_id). Another project's reviews never
-- count toward this rule.
CREATE OR REPLACE FUNCTION public.report_pmo_benefits_run(p_rule public.alert_rules, p_day date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cnt bigint := 0; win int; fired int := 0; t_en text; t_ar text; b_en text; b_ar text; ch text;
DECLARE tgt text; cond text;
BEGIN
  IF p_rule.project_id IS NULL THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id;
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'missing_project_scope');
    RETURN 0;
  END IF;
  tgt := public.deviation_alert_target(p_rule, 'benefits');
  DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target <> tgt;
  win := coalesce((p_rule.params ->> 'window_days')::int, 7);
  IF to_regclass('public.pmo_benefit_reviews') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews'
                    AND column_name = 'next_review_date') THEN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews' AND column_name = 'project_id') THEN
      cond := 'project_id::text = $2::text';
    ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews' AND column_name = 'site_id') THEN
      cond := 'site_id IN (SELECT id FROM public.sites WHERE project_id = $2)';
    ELSIF EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews' AND column_name = 'data') THEN
      cond := 'data ->> ''project_id'' = $2::text';
    ELSE
      PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
      RETURN 0;
    END IF;
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.pmo_benefit_reviews'
        || ' WHERE next_review_date IS NOT NULL AND next_review_date <= $1 AND %s'
        || CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'pmo_benefit_reviews' AND column_name = 'outcome')
                THEN ' AND (outcome IS NULL OR outcome NOT IN (''completed'', ''closed''))' ELSE '' END,
        cond) INTO cnt USING p_day + make_interval(days => win), p_rule.project_id;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
      RETURN 0;
    END;
  ELSIF to_regclass('public.register_records') IS NOT NULL
        AND to_regclass('public.sites') IS NOT NULL THEN
    SELECT count(*) INTO cnt
      FROM public.register_records r
      LEFT JOIN public.sites s ON s.id = r.site_id
     WHERE r.register_key = 'benefit_reviews' AND r.is_current AND r.state <> 'voided'
       AND (s.project_id = p_rule.project_id OR r.data ->> 'project_id' = p_rule.project_id::text)
       AND (r.data ->> 'next_review_date') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       AND (r.data ->> 'next_review_date') <= (p_day + make_interval(days => win))::text
       AND coalesce(r.data ->> 'review_outcome', '') NOT IN ('completed', 'closed');
  ELSE
    PERFORM public.report_alert_skip_log(p_rule.id, p_day, p_rule.kind, 'awaiting_source');
    RETURN 0;
  END IF;
  IF NOT public.report_alert_compare(p_rule.params ->> 'op', cnt, (p_rule.params ->> 'value')::numeric) THEN
    DELETE FROM public.report_alert_pending WHERE rule = p_rule.id AND target = tgt;
    RETURN 0;
  END IF;
  ch := coalesce(p_rule.params ->> 'channels', 'in_app');
  IF NOT public.report_alert_fire_check(p_rule.id, tgt, cnt, ch,
      (p_rule.params ->> 'pending_minutes')::int, (p_rule.params ->> 'cooldown_hours')::int) THEN RETURN 0; END IF;
  t_en := replace(replace(replace(p_rule.title_en, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  t_ar := replace(replace(replace(p_rule.title_ar, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  b_en := replace(replace(replace(p_rule.body_en, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  b_ar := replace(replace(replace(p_rule.body_ar, '{{value}}', cnt::text), '{{days}}', win::text), '{{project_id}}', p_rule.project_id::text);
  fired := public.alert_rule_notify(p_rule.id, 'day:' || p_day::text, tgt, NULL,
    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
    public.deviation_alert_link(p_rule), 'reports');
  RETURN fired;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'deviation_alert_link(public.alert_rules)',
      'deviation_alert_target(public.alert_rules,text)',
      'report_threshold_measure(text,text,uuid)',
      'report_threshold_measure(text,text)',
      'report_threshold_run(public.alert_rules,date)',
      'report_pmo_metric_run(public.alert_rules,date)',
      'report_pmo_gate_run(public.alert_rules,date)',
      'report_pmo_benefits_run(public.alert_rules,date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION
      public.report_threshold_measure(text, text, uuid),
      public.report_threshold_measure(text, text),
      public.report_threshold_run(public.alert_rules, date),
      public.report_pmo_metric_run(public.alert_rules, date),
      public.report_pmo_gate_run(public.alert_rules, date),
      public.report_pmo_benefits_run(public.alert_rules, date) TO pmis_app;
  END IF;
END $$;


INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('deviation_alerts_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'deviation_alerts',
          'tables', jsonb_build_array('alert_rules')),
        'Deviation alerts: explicit project scope enforced in the 0900 engine (no project, no fire; threshold, pmo_metrics_get, gates and benefits filtered to the project; pending/cooldown/link by project), exception-report link, central notification matrix type, test record and delete (migration 9995).');
