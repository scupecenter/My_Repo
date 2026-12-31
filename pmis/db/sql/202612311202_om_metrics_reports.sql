-- 202612311202_om_metrics_reports
-- Mirror: db/sql/202612311202_om_metrics_reports.sql (byte-identical).
-- MRG-05 port of feat/om6-metrics-reports-999742 (metrics half only; operations half is in #4463).
-- 202612311202_om_metrics_reports (O&M PR6 of 8): Uptime / MTTR / MTBF / SLA
-- compliance / DLP aging and reports, computed from the PR5 fault ledger
-- (the O&M operations carrier) and the existing warranty_dlp register. OFF by default.
-- Mirror: db/sql/202612311202_om_metrics_reports.sql (kept byte-identical).
--
-- APPROVED FORMULAS (one definition, in om_metrics_compute; the API rules
-- file mirrors them for display only and never recomputes a stored number):
--   period_hours   = (to - from) in hours
--   downtime_hours = sum over CM/EM faults of the overlap of
--                    [reported_at, coalesce(restored_at, to)] with [from, to]
--                    (PM is planned work and never counts as downtime)
--   uptime_pct     = 100 * (period_hours - downtime_hours) / period_hours,
--                    clamped to [0, 100]; NULL when period_hours <= 0
--   mttr_hours     = mean(restored_at - reported_at) over CM/EM faults
--                    restored inside the period; NULL when none restored
--   mtbf_hours     = (period_hours - downtime_hours) / failures, failures =
--                    CM/EM faults reported inside the period; NULL when 0
--   sla_compliance = 100 * restored_on_time / restored_total over faults
--                    restored inside the period (restored_at <= sla_restore_due);
--                    NULL when none restored
--   dlp_aging      = open warranty_dlp claims (claim_status Raised/Accepted)
--                    bucketed by age in days at `to`: 0-30, 31-60, 61-90, 91+
-- Reports ride the existing Report Center / exports scope: every door first
-- passes om_scope_check('report_center'|'exports', project, ...) from the O&M operations carrier,
-- so FORCE RLS + custody scope + project scope apply unchanged. Snapshots are
-- stored per project/period with the formula version; recomputing the same
-- period replaces the snapshot and is audited. AI can_execute hard false.
-- On-premise; project_id NOT NULL; no tenant/SaaS; no trigger dropped.
-- Dependency: stacked on PR5 (the O&M operations carrier); O&M core PR1-PR4 not on main, see the O&M operations carrier.
-- 202612311202 verified free on main ab8e521fad8e and in migration-reservations.md
-- 2026-12-26; sorts after the O&M operations carrier and before the 9997 policy sweep.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.metrics',
        '{"version": 0, "enabled": false, "uptime_target_pct": 99.5, "dlp_aging_days": [30, 60, 90], "ai": {"can_execute": false}}'::jsonb,
        'O&M metrics (202612311202): switch (off by default), uptime target percent and DLP aging bucket edges in days. AI can_execute stays false. Changed only through admin_save_om_metrics.',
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
   '{"version": 0, "enabled": false, "uptime_target_pct": 99.5, "dlp_aging_days": [30, 60, 90], "ai": {"can_execute": false}}'::jsonb,
   'admin_save_om_metrics', '/admin/settings/operations/om-metrics',
   'O&M metrics (202612311202): switch (off by default), uptime target, DLP aging buckets; AI can_execute hard false.',
   'om metrics (202612311202): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","uptime_target_pct","dlp_aging_days","ai"]}'::jsonb,
   '{"control":"json","section":"operations/om-metrics","label_en":"O&M metrics","label_ar":"مؤشرات الصيانة","order":120}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/operations/om-metrics","en":"O&M metrics settings screen","ar":"شاشة إعدادات مؤشرات الصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.om_metric_snapshots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES public.projects (id) ON DELETE RESTRICT,
  period_from     timestamptz NOT NULL,
  period_to       timestamptz NOT NULL,
  formula_version integer NOT NULL DEFAULT 1 CHECK (formula_version >= 1),
  metrics         jsonb NOT NULL,
  ai_can_execute  boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false),
  computed_by     uuid REFERENCES public.users (id) ON DELETE SET NULL,
  computed_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to > period_from),
  UNIQUE (project_id, period_from, period_to, formula_version)
);
CREATE INDEX IF NOT EXISTS om_metric_snapshots_project_idx
  ON public.om_metric_snapshots (project_id, period_to DESC);
COMMENT ON TABLE public.om_metric_snapshots IS '202612311202: stored Uptime/MTTR/MTBF/SLA/DLP-aging snapshots per project and period; definer doors only.';

DO $$
DECLARE r text;
BEGIN
  ALTER TABLE public.om_metric_snapshots ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.om_metric_snapshots FORCE ROW LEVEL SECURITY;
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.om_metric_snapshots TO pmis_reset_owner;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'om.metrics'),
    '{"version":0,"enabled":false,"uptime_target_pct":99.5,"dlp_aging_days":[30,60,90],"ai":{"can_execute":false}}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION public.om_metrics_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_metrics_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail','A signed-in actor is required.')); END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'O&M metrics are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

-- The one computation. Pure over om_faults + warranty_dlp; no hand-written
-- numbers anywhere else in the system.
CREATE OR REPLACE FUNCTION public.om_metrics_compute(p_project uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_metrics_cfg();
  period_h numeric := extract(epoch FROM (p_to - p_from)) / 3600.0;
  downtime_h numeric; failures int; restored_total int; restored_on_time int;
  mttr_h numeric; dlp jsonb;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'period_to must be after period_from.'));
  END IF;
  IF to_regclass('public.om_faults') IS NULL THEN
    downtime_h:=0; failures:=0; restored_total:=0; restored_on_time:=0; mttr_h:=NULL;
  ELSE
  SELECT coalesce(sum(extract(epoch FROM
           (least(coalesce(f.restored_at, p_to), p_to) - greatest(f.reported_at, p_from))) / 3600.0), 0)
    INTO downtime_h
    FROM public.om_faults f
   WHERE f.project_id = p_project AND f.kind IN ('CM','EM') AND f.status <> 'cancelled'
     AND f.reported_at < p_to AND coalesce(f.restored_at, p_to) > p_from;
  SELECT count(*) INTO failures FROM public.om_faults f
   WHERE f.project_id = p_project AND f.kind IN ('CM','EM') AND f.status <> 'cancelled'
     AND f.reported_at >= p_from AND f.reported_at < p_to;
  SELECT count(*), count(*) FILTER (WHERE f.restored_at <= f.sla_restore_due),
         avg(extract(epoch FROM (f.restored_at - f.reported_at)) / 3600.0)
    INTO restored_total, restored_on_time, mttr_h
    FROM public.om_faults f
   WHERE f.project_id = p_project AND f.kind IN ('CM','EM')
     AND f.restored_at IS NOT NULL AND f.restored_at >= p_from AND f.restored_at < p_to;
  END IF;
  SELECT jsonb_build_object(
      'bucket_0_30', count(*) FILTER (WHERE age_days <= 30),
      'bucket_31_60', count(*) FILTER (WHERE age_days BETWEEN 31 AND 60),
      'bucket_61_90', count(*) FILTER (WHERE age_days BETWEEN 61 AND 90),
      'bucket_91_plus', count(*) FILTER (WHERE age_days > 90),
      'open_total', count(*))
    INTO dlp
    FROM (SELECT (p_to::date - (r.data ->> 'claim_date')::date) AS age_days
            FROM public.register_records r
           WHERE r.register_key = 'warranty_dlp' AND r.is_current AND r.state <> 'voided'
             AND coalesce(r.data ->> 'claim_status', '') IN ('Raised','Accepted')
             AND coalesce(r.data ->> 'claim_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
             AND (r.data ->> 'project_id' = p_project::text
                  OR EXISTS (SELECT 1 FROM public.sites s
                              WHERE s.id = r.site_id AND s.project_id = p_project))) q;
  RETURN jsonb_build_object(
    'project_id', p_project, 'period_from', p_from, 'period_to', p_to,
    'formula_version', 1,
    'period_hours', round(period_h, 4),
    'downtime_hours', round(downtime_h, 4),
    'uptime_pct', CASE WHEN period_h > 0
      THEN round(least(100, greatest(0, 100 * (period_h - downtime_h) / period_h)), 4) END,
    'uptime_target_pct', (cfg ->> 'uptime_target_pct')::numeric,
    'failures', failures,
    'mttr_hours', CASE WHEN restored_total > 0 THEN round(mttr_h, 4) END,
    'mtbf_hours', CASE WHEN failures > 0 THEN round((period_h - downtime_h) / failures, 4) END,
    'restored_total', restored_total,
    'restored_on_time', restored_on_time,
    'sla_compliance_pct', CASE WHEN restored_total > 0
      THEN round(100.0 * restored_on_time / restored_total, 4) END,
    'dlp_aging', dlp,
    'ai_can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail','A signed-in actor is required.')); END IF;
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
    IF k NOT IN ('enabled','uptime_target_pct','dlp_aging_days','ai') THEN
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
  IF NOT public.app_project_visible(p_project) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  RETURN public.om_metrics_compute(p_project, p_from, p_to);
END $$;

CREATE OR REPLACE FUNCTION public.om_metrics_snapshot(p_project uuid, p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m jsonb; snap public.om_metric_snapshots%ROWTYPE;
BEGIN
  PERFORM public.om_metrics_require_enabled();
  IF NOT public.app_project_visible(p_project) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Outside project scope.'));
  END IF;
  m := public.om_metrics_compute(p_project, p_from, p_to);
  INSERT INTO public.om_metric_snapshots (project_id, period_from, period_to, metrics, computed_by)
  VALUES (p_project, p_from, p_to, m, public.app_actor())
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
  IF NOT public.app_project_visible(p_project) THEN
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
    'om_metrics_cfg()','om_metrics_require_enabled()',
    'om_metrics_compute(uuid,timestamptz,timestamptz)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_metrics_json()','admin_save_om_metrics(jsonb,text,integer)',
    'om_metrics_report(uuid,timestamptz,timestamptz)',
    'om_metrics_snapshot(uuid,timestamptz,timestamptz)',
    'om_metrics_snapshots_list(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- data-reset classification is registered by the reset carrier; no in-place function patch here.

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'om_metrics_applied', 'setting', 'om.metrics',
        jsonb_build_object('migration', 202612311202, 'enabled', false, 'ai_can_execute', false),
        'Migration 202612311202: O&M Uptime/MTTR/MTBF/SLA compliance/DLP aging with approved formulas and reports; off by default.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'om_metrics_applied');

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['user_role_assignment_programs'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position('''' || t || '''' IN def) = 0 THEN
      IF position('''automation_flows''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: automation_flows anchor was not found'; END IF;
      def := replace(def, '''automation_flows''', '''automation_flows'', ''' || t || '''');
      EXECUTE def;
    END IF;
  END LOOP;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''program_target_benefits''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''program_target_benefits'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''program_target_benefits''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''program_target_benefits'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''gecol_pr_links''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''gecol_pr_links'', ''delete'', ''gecol'', ''ARRAY[''''gecol'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''gecol_pr_links''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''gecol_pr_links'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''om_metric_snapshots''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''om_metric_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''om_metric_snapshots''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''om_metric_snapshots'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.program_target_benefits TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.user_role_assignment_programs TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.gecol_pr_links TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.om_metric_snapshots TO sham_reset_owner'; END IF; END $$;
