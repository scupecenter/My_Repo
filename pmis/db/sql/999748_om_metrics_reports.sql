-- 999748_om_metrics_reports: Uptime / MTTR / MTBF / SLA compliance
-- (response + resolution, overall and per priority P1-P4) / DLP aging,
-- folded into the KPI Report Center survivor from #4467. The original
-- carrier was stacked on a superseded operations draft (om_faults /
-- om_scope_check / om_require_actor, none of which exist in the surviving
-- carriers), so the computation is re-based on the surviving source door
-- tables om_noc_events / om_tickets (unified IF NOT EXISTS definitions
-- shared by 999724 #4463 and 999725). DLP has ONE source in both doors:
-- DLP-flagged om_tickets; no second DLP register is read here.
-- Every unique #4467 function is preserved: the ONE om.metrics settings
-- key (OFF by default; it also carries the KPI report's SLA targets,
-- uptime target and DLP bucket edges -- there is no second KPI key) +
-- admin door, om_metric_snapshots with formula version,
-- report/snapshot/list doors, data-reset classification.
-- Mirror: db/sql/999748_om_metrics_reports.sql (kept byte-identical).
--
-- APPROVED FORMULAS (exact; ONE definition in om_metrics_engine, 999725;
-- om_kpi_json and om_metrics_compute only format its aggregates;
-- NULL when N=0):
--   T_total                  = period length
--   T_approved_maintenance   = clipped overlap of planned AND approved
--                              maintenance episodes
--   T_unplanned              = clipped overlap of unplanned episodes net of
--                              documented paused minutes
--   uptime_pct = (1 - T_unplanned / (T_total - T_approved_maintenance)) * 100
--   mttr_hours = sum(restored_at - opened_at - paused) / N_restored
--   mtbf_hours = (T_total - T_approved_maintenance - T_unplanned) / N_failures
--   sla compliance response/resolution = 100 * within target / measured,
--     overall and per priority P1-P4 (targets from Settings om.metrics by
--     severity critical=P1, high=P2, medium=P3, low=P4)
--   dlp_aging  = open DLP-flagged om_tickets bucketed by age in days at
--     period end: 0-30, 31-60, 61-90, 91+ (the one DLP source)
-- Doors fail closed: signed-in actor + project visibility
-- (app_project_visible) under FORCE RLS; surface (report_center / exports /
-- reports) is named in the scope check. Snapshots are stored per
-- project/period with the formula version; recomputing the same period
-- replaces the snapshot and is audited. AI can_execute hard false.
-- On-premise; project_id NOT NULL; no tenant/SaaS; no trigger dropped.
-- 999748 sorts after 999725 (its source tables) and before the 9997 sweep;
-- renumbered off the om core custody handover number owned by #4481
-- (one number one owner).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.metrics',
        '{"version": 0, "enabled": false, "uptime_target_pct": 99.5, "response_minutes": {"critical": 30, "high": 60, "medium": 240, "low": 480}, "resolution_minutes": {"critical": 240, "high": 480, "medium": 1440, "low": 4320}, "dlp_aging_days": [30, 60, 90], "ai": {"can_execute": false}}'::jsonb,
        'O&M KPI/metrics (999748): the one settings key, OFF by default; uptime target, SLA response/resolution minutes per severity and DLP aging bucket edges for both the om_kpi Report Center report and the metrics/snapshot doors. AI can_execute stays false. Changed only through admin_save_om_metrics.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_metrics' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_metrics BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.metrics') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_metrics_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_metrics_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.metrics' OR NEW.key = 'om.metrics') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_metrics_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_metrics_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.metrics') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.metrics', 'data', 'object',
   '{"version": 0, "enabled": false, "uptime_target_pct": 99.5, "response_minutes": {"critical": 30, "high": 60, "medium": 240, "low": 480}, "resolution_minutes": {"critical": 240, "high": 480, "medium": 1440, "low": 4320}, "dlp_aging_days": [30, 60, 90], "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_metrics', '/admin/settings/operations/om-metrics',
   'O&M KPI/metrics (999748): one key, OFF by default; uptime target, SLA minutes per severity, DLP aging buckets; AI can_execute hard false.',
   'om metrics (999748): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","uptime_target_pct","response_minutes","resolution_minutes","dlp_aging_days","ai"]}'::jsonb,
   '{"control":"json","section":"operations/om-metrics","label_en":"O&M metrics","label_ar":"مؤشرات الصيانة","order":120}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations/om-metrics","en":"O&M metrics settings screen","ar":"شاشة إعدادات مؤشرات الصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_metric_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  period_from     timestamptz NOT NULL,
  period_to       timestamptz NOT NULL,
  formula_version integer NOT NULL DEFAULT 2 CHECK (formula_version >= 1),
  metrics         jsonb NOT NULL,
  ai_can_execute  boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  computed_by     uuid REFERENCES public.users (id) ON DELETE SET NULL,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to > period_from),
  UNIQUE (project_id, period_from, period_to, formula_version)
);
CREATE INDEX IF NOT EXISTS om_metric_snapshots_project_idx
  ON public.om_metric_snapshots (project_id, period_to DESC);
COMMENT ON TABLE public.om_metric_snapshots IS '999748: stored Uptime/MTTR/MTBF/SLA/DLP-aging snapshots per project and period; definer doors only.';

DO $$
DECLARE r text;
BEGIN
  ALTER TABLE public.om_metric_snapshots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.om_metric_snapshots FORCE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                   AND tablename = 'om_metric_snapshots' AND policyname = 'rls_definer') THEN
    CREATE POLICY rls_definer ON public.om_metric_snapshots TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                   AND tablename = 'om_metric_snapshots' AND policyname = 'om_project_scope') THEN
    CREATE POLICY om_project_scope ON public.om_metric_snapshots AS RESTRICTIVE TO sham_app, pmis_app
      USING (public.app_project_visible(project_id)) WITH CHECK (public.app_project_visible(project_id));
  END IF;
  REVOKE ALL ON public.om_metric_snapshots FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.om_metric_snapshots FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.om_metric_snapshots TO pmis_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.om_metric_snapshots TO pmis_reset_owner;
  END IF;
END $$;

-- The one settings reader is om_kpi_settings() (999725, key om.metrics);
-- this is only its projection without the derived bucket alias.
CREATE OR REPLACE FUNCTION public.om_metrics_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.om_kpi_settings() - 'dlp_bucket_days'
$$;

CREATE OR REPLACE FUNCTION public.om_metrics_require_actor() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'om metrics requires a session or a job' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Fail-closed scope: signed-in actor and the project visible to them
-- (project isolation), for the named surface. Replaces the superseded
-- draft's om_scope_check, which no surviving carrier defines.
CREATE OR REPLACE FUNCTION public.om_metrics_scope_check(p_surface text, p_project uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_metrics_require_actor();
  IF p_surface NOT IN ('report_center', 'exports', 'reports') THEN RETURN false; END IF;
  IF p_project IS NULL THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.projects WHERE id = p_project)
     AND public.app_project_visible(p_project);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_metrics_cfg();
BEGIN
  PERFORM public.om_metrics_require_actor();
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M metrics are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

-- The project-scoped door over the ONE engine (om_metrics_engine, 999725):
-- same aggregates, same DLP source (DLP-flagged om_tickets), formatted as
-- the project summary. No formula is recomputed here.
CREATE OR REPLACE FUNCTION public.om_metrics_compute(p_project uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_metrics_cfg();
  e jsonb;
  period_h numeric; approved_h numeric; unplanned_h numeric;
  failures int; restored_total int; mttr_h numeric;
  response_total int; response_on_time int;
  resolution_total int; resolution_on_time int;
  sla_p jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'period_to must be after period_from.'));
  END IF;
  e := public.om_metrics_engine(jsonb_build_object(
    'from', p_from, 'to', p_to, 'project_id', p_project,
    'dlp_as_of', p_to::date));
  period_h := (e ->> 'period_min')::numeric / 60;
  approved_h := (e ->> 'approved_min')::numeric / 60;
  unplanned_h := (e ->> 'downtime_min')::numeric / 60;
  failures := (e ->> 'n_fail')::int;
  restored_total := (e ->> 'n_restored')::int;
  mttr_h := (e ->> 'mttr_h')::numeric;
  response_total := (e ->> 'n_resp')::int;
  response_on_time := (e ->> 'resp_ok')::int;
  resolution_total := (e ->> 'n_reso')::int;
  resolution_on_time := (e ->> 'reso_ok')::int;
  SELECT coalesce(jsonb_object_agg(k, jsonb_build_object(
           'response_total', (v ->> 'resp_n')::int,
           'response_on_time', (v ->> 'resp_ok')::int,
           'response_pct', CASE WHEN (v ->> 'resp_n')::int = 0 THEN NULL
                                ELSE round((100.0 * (v ->> 'resp_ok')::numeric
                                            / (v ->> 'resp_n')::numeric)::numeric, 4) END,
           'resolution_total', (v ->> 'reso_n')::int,
           'resolution_on_time', (v ->> 'reso_ok')::int,
           'resolution_pct', CASE WHEN (v ->> 'reso_n')::int = 0 THEN NULL
                                  ELSE round((100.0 * (v ->> 'reso_ok')::numeric
                                              / (v ->> 'reso_n')::numeric)::numeric, 4) END)),
         '{}'::jsonb)
    INTO sla_p
    FROM jsonb_each(e -> 'sla_p') AS t(k, v);
  RETURN jsonb_build_object(
    'project_id', p_project, 'period_from', p_from, 'period_to', p_to,
    'formula_version', 2,
    'period_hours', round(period_h, 4),
    'approved_maintenance_hours', round(approved_h, 4),
    'downtime_hours', round(unplanned_h, 4),
    'uptime_pct', CASE WHEN failures = 0 OR period_h - approved_h <= 0 THEN NULL
      ELSE round(((1 - unplanned_h / (period_h - approved_h)) * 100)::numeric, 4) END,
    'uptime_target_pct', (cfg ->> 'uptime_target_pct')::numeric,
    'failures', failures,
    'mttr_hours', CASE WHEN restored_total = 0 THEN NULL ELSE round(mttr_h, 4) END,
    'mtbf_hours', CASE WHEN failures = 0 THEN NULL
      ELSE round(((period_h - approved_h - unplanned_h) / failures)::numeric, 4) END,
    'restored_total', restored_total,
    'restored_on_time', resolution_on_time,
    'response_total', response_total,
    'response_on_time', response_on_time,
    'resolution_total', resolution_total,
    'resolution_on_time', resolution_on_time,
    'sla_response_pct', CASE WHEN response_total = 0 THEN NULL
      ELSE round((100.0 * response_on_time / response_total)::numeric, 4) END,
    'sla_compliance_pct', CASE WHEN resolution_total = 0 THEN NULL
      ELSE round((100.0 * resolution_on_time / resolution_total)::numeric, 4) END,
    'sla_by_priority', sla_p,
    'dlp_aging', jsonb_build_object(
      'bucket_0_30', (e ->> 'dlp_b1')::int,
      'bucket_31_60', (e ->> 'dlp_b2')::int,
      'bucket_61_90', (e ->> 'dlp_b3')::int,
      'bucket_91_plus', (e ->> 'dlp_b4')::int,
      'open_total', (e ->> 'n_dlp')::int,
      'avg_age_days', CASE WHEN (e ->> 'n_dlp')::int = 0 THEN NULL
                           ELSE round((e ->> 'dlp_avg')::numeric, 2) END,
      'overdue_count', (e ->> 'dlp_overdue')::int,
      'source', 'om_tickets_dlp'),
    'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  PERFORM public.om_metrics_require_actor();
  SELECT * INTO s FROM public.settings WHERE key = 'om.metrics';
  RETURN public.om_metrics_cfg() || jsonb_build_object(
    'updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_metrics(p_config jsonb, p_reason text, p_version integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; k text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om metrics: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.metrics' FOR UPDATE;
  cur := public.om_metrics_cfg();
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_config) LOOP
    IF k NOT IN ('enabled','uptime_target_pct','response_minutes','resolution_minutes','dlp_aging_days','ai') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.');
  END IF;
  IF coalesce((p_config -> 'ai' ->> 'can_execute')::boolean, false) THEN
    errs := errs || public.reg_err_item('/ai/can_execute', 'invalid', 'AI can_execute stays false.');
  END IF;
  IF coalesce((p_config ->> 'uptime_target_pct')::numeric, 0) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/uptime_target_pct', 'invalid', 'Between 0 and 100.');
  END IF;
  FOR k IN SELECT unnest(ARRAY['response_minutes','resolution_minutes']) LOOP
    IF jsonb_typeof(p_config -> k) IS DISTINCT FROM 'object'
       OR EXISTS (SELECT 1 FROM unnest(ARRAY['critical','high','medium','low']) sev
                   WHERE coalesce((p_config -> k ->> sev)::numeric, 0) <= 0) THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid',
        'Minutes per severity (critical/high/medium/low), each above 0.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'dlp_aging_days') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_config -> 'dlp_aging_days') <> 3
     OR coalesce((p_config -> 'dlp_aging_days' ->> 0)::int, 0) <= 0
     OR coalesce((p_config -> 'dlp_aging_days' ->> 1)::int, 0)
        <= coalesce((p_config -> 'dlp_aging_days' ->> 0)::int, 0)
     OR coalesce((p_config -> 'dlp_aging_days' ->> 2)::int, 0)
        <= coalesce((p_config -> 'dlp_aging_days' ->> 1)::int, 0) THEN
    errs := errs || public.reg_err_item('/dlp_aging_days', 'invalid',
      'Three increasing bucket edges in days.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  UPDATE public.settings
     SET value = (p_config || jsonb_build_object('version', v + 1, 'ai', jsonb_build_object('can_execute', false))),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'om.metrics';
  PERFORM public.log_audit_write('om_metrics_saved', 'setting', 'om.metrics', cur,
    public.om_metrics_cfg(), p_reason);
  RETURN public.om_metrics_json();
END $$;

-- Report door (Report Center scope) and snapshot door (exports scope for the
-- stored copy). Both fail closed outside project scope.
CREATE OR REPLACE FUNCTION public.om_metrics_report(p_project uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_metrics_require_enabled();
  IF NOT public.om_metrics_scope_check('report_center', p_project) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN public.om_metrics_compute(p_project, p_from, p_to);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_snapshot(p_project uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m jsonb; snap public.om_metric_snapshots%ROWTYPE;
BEGIN
  PERFORM public.om_metrics_require_enabled();
  IF NOT public.om_metrics_scope_check('exports', p_project) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  m := public.om_metrics_compute(p_project, p_from, p_to);
  INSERT INTO public.om_metric_snapshots (project_id, period_from, period_to, formula_version, metrics, computed_by)
  VALUES (p_project, p_from, p_to, 2, m, public.app_actor())
  ON CONFLICT (project_id, period_from, period_to, formula_version)
  DO UPDATE SET metrics = EXCLUDED.metrics, computed_by = EXCLUDED.computed_by, computed_at = now()
  RETURNING * INTO snap;
  PERFORM public.log_audit_write('om_metrics_snapshot', 'om_metric_snapshot', snap.id::text, NULL,
    jsonb_build_object('project_id', p_project, 'period_from', p_from, 'period_to', p_to), NULL);
  RETURN m || jsonb_build_object('snapshot_id', snap.id, 'computed_at', snap.computed_at);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_snapshots_list(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.om_metrics_require_enabled();
  IF NOT public.om_metrics_scope_check('reports', p_project) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'period_from', s.period_from,
             'period_to', s.period_to, 'metrics', s.metrics, 'computed_at', s.computed_at)
             ORDER BY s.period_to DESC)
      FROM (SELECT * FROM public.om_metric_snapshots WHERE project_id = p_project
             ORDER BY period_to DESC LIMIT 100) s), '[]'::jsonb));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_metrics_cfg()','om_metrics_require_actor()',
    'om_metrics_scope_check(text,uuid)','om_metrics_require_enabled()',
    'om_metrics_compute(uuid,timestamptz,timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_metrics_json()','admin_save_om_metrics(jsonb,text,integer)',
    'om_metrics_report(uuid,timestamptz,timestamptz)',
    'om_metrics_snapshot(uuid,timestamptz,timestamptz)',
    'om_metrics_snapshots_list(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''om_metric_snapshots''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
    END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''om_metric_snapshots'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''om_metric_snapshots''' IN def) = 0 THEN
    IF position('''site_weather''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
    END IF;
    def := replace(def, '''site_weather'', ', '''site_weather'', ''om_metric_snapshots'', ');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_metrics_applied', 'setting', 'om.metrics',
        jsonb_build_object('migration', 999748, 'enabled', false, 'ai_can_execute', false),
        'Migration 999748: O&M Uptime/MTTR/MTBF/SLA compliance P1-P4/DLP aging with exact approved formulas (NULL when N=0) and reports, folded from #4467; one om.metrics key OFF by default carrying KPI targets too.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_metrics_applied');
