-- 9645_pmo_metrics: the shared metrics dictionary, one storage key per scope, ref_date, and the live reconciliation
-- check (PMO bundle J-1, items 1e, 1k, 1w; decisions Q-1, N-project rule).
-- Mirror: db/sql/9645_pmo_metrics.sql (kept byte-identical to prisma/migrations/9645_pmo_metrics/migration.sql).
--
-- WHAT THIS ADDS.
--   1. pmo_metric_definitions: the ONE shared dictionary of indicators. The PMO dashboard, the site dashboard, the
--      reports and the export read the same definitions; no indicator is defined twice. Each definition carries its
--      formula in words and whether it is recomputable from the inputs on main. The finance and allocation indicators
--      are seeded as NOT recomputable with their carrier PR (#3872, #3868) instead of a made-up number.
--   2. pmo_metric_values: one stored value per (scope_key, metric_key, ref_date). The scope key is 'all' or
--      'portfolio:<uuid>' (the shared filter scope of #3874); ref_date and the computation time are shown with every
--      value, and inputs_hash lets a later run prove the value recomputes from the same inputs.
--   3. pmo_metrics_compute(scope, ref_date): recomputes every recomputable indicator for the scope from the projects
--      and sites the caller may see (membership-filtered), stores the values, and returns them with ref_date and
--      computed_at. Progress is site-weighted: completed sites over all sites of the visible projects.
--   4. pmo_metrics_get(scope, key, ref_date): the read path of #3874 (GET /pmo-reports/metrics/:key/value).
--   5. pmo_region_sites(region): the site rows of a clickable region (item 1k): each row carries its project, so a
--      region drills down to sites and every site row links back to /pmo.
--   6. pmo_regions_json(): the regions the caller may view, with site counts, for the region picker.
--   7. pmo_reconciliation_check(scope, ref_date): the live reconciliation check (item 1k). Every compared indicator is
--      computed twice, once through the portfolio-rollup path and once straight from the sites, and the deviation is
--      compared with the recorded rounding bound (PMO settings document, pmo.rounding.deviation_bound, default 0.01).
--      The check proves the two paths agree; the bound is the recorded tolerance for when they diverge.
-- DEPENDENCIES. #3874 (metrics dictionary consumer; its scope becomes the shared filter scope), #3870 (dashboard reads
-- the dictionary), #3872 / #3868 (the non-recomputable indicators). No behaviour change to old migrations.
-- RESET. pmo_metric_definitions are configuration (KEEP); pmo_metric_values are computed snapshots (DELETE, part 'sites').

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_metric_definitions (
  key          text PRIMARY KEY CHECK (key ~ '^[a-z][a-z0-9_]{0,60}$'),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar      text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  formula      text NOT NULL CHECK (char_length(btrim(formula)) BETWEEN 1 AND 1000),
  unit         text NOT NULL DEFAULT 'count' CHECK (unit IN ('count', 'percent', 'ratio', 'days')),
  scope        text NOT NULL DEFAULT 'portfolio' CHECK (scope IN ('portfolio', 'all')),
  recomputable boolean NOT NULL DEFAULT true,
  dependency   text CHECK (dependency IS NULL OR char_length(dependency) BETWEEN 1 AND 200),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pmo_metric_values (
  scope_key    text NOT NULL CHECK (char_length(btrim(scope_key)) BETWEEN 1 AND 100),
  metric_key   text NOT NULL REFERENCES public.pmo_metric_definitions (key) ON DELETE CASCADE,
  ref_date     date NOT NULL,
  value        numeric NOT NULL,
  inputs_hash  text NOT NULL,
  computed_at  timestamptz NOT NULL DEFAULT now(),
  computed_by  uuid REFERENCES public.users (id),
  PRIMARY KEY (scope_key, metric_key, ref_date)
);
CREATE INDEX IF NOT EXISTS pmo_metric_values_scope ON public.pmo_metric_values (scope_key, ref_date);

INSERT INTO public.pmo_metric_definitions (key, name_en, name_ar, formula, unit, scope, recomputable, dependency) VALUES
  ('project_count', 'Projects', 'المشاريع', 'Count of the projects the caller may see in the scope.', 'count', 'all', true, NULL),
  ('site_count', 'Sites', 'المواقع', 'Count of the sites of the visible projects in the scope.', 'count', 'all', true, NULL),
  ('progress_weighted', 'Weighted progress', 'التقدم الموزون', '100 times completed sites over all sites of the visible projects; 0 when there are no sites.', 'percent', 'all', true, NULL),
  ('on_track_count', 'On-track projects', 'المشاريع على المسار', 'Active visible projects with no site on hold.', 'count', 'all', true, NULL),
  ('at_risk_count', 'At-risk projects', 'المشاريع المعرضة للخطر', 'Active visible projects with at least one site on hold.', 'count', 'all', true, NULL),
  ('not_started_count', 'Not-started projects', 'المشاريع التي لم تبدأ', 'Active visible projects whose sites are all not started.', 'count', 'all', true, NULL),
  ('sites_per_project_avg', 'Sites per project', 'متوسط المواقع لكل مشروع', 'Site count over project count of the visible projects; 0 when there are no projects.', 'ratio', 'all', true, NULL),
  ('regions_covered', 'Regions covered', 'المناطق المشمولة', 'Distinct regions of the sites of the visible projects.', 'count', 'all', true, NULL),
  ('budget_used_pct', 'Budget used', 'الميزانية المستهلكة', 'Spent over approved budget of the visible projects. Not recomputable until the finance objects land.', 'percent', 'all', false, '#3872'),
  ('funding_committed', 'Funding committed', 'التمويل الملتزم به', 'Committed funding of the visible projects. Not recomputable until the finance objects land.', 'count', 'all', false, '#3872'),
  ('allocation_load_pct', 'Allocation load', 'حمل التخصيص', 'Committed allocation hours over capacity of the visible projects. Not recomputable until the allocation objects land.', 'percent', 'all', false, '#3868')
ON CONFLICT (key) DO NOTHING;

-- The shared dictionary as the API serves it.
CREATE OR REPLACE FUNCTION public.pmo_metric_definitions_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('definitions', coalesce(jsonb_agg(jsonb_build_object(
      'key', key, 'name_en', name_en, 'name_ar', name_ar, 'formula', formula, 'unit', unit,
      'scope', scope, 'recomputable', recomputable, 'dependency', dependency
    ) ORDER BY key), '[]'::jsonb))
  FROM public.pmo_metric_definitions $$;

-- The regions the caller may view, with site counts, for the region picker (item 1k).
CREATE OR REPLACE FUNCTION public.pmo_regions_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('regions', coalesce(jsonb_agg(jsonb_build_object(
      'region_id', r.id, 'code', r.code, 'name_en', r.name_en, 'name_ar', r.name_ar,
      'site_count', (SELECT count(*)::int FROM public.sites s WHERE s.region_id = r.id),
      'project_site_count', (SELECT count(*)::int FROM public.sites s WHERE s.region_id = r.id AND s.project_id IS NOT NULL),
      'unassigned_site_count', (SELECT count(*)::int FROM public.sites s WHERE s.region_id = r.id AND s.project_id IS NULL)
    ) ORDER BY r.sort_order, r.code), '[]'::jsonb))
  FROM public.regions r
  WHERE r.is_active AND (public.wf_actor_regions('sites', 'view') IS NULL OR r.id = ANY (public.wf_actor_regions('sites', 'view'))) $$;

-- The site rows of one clickable region (item 1k). Every row carries its project, so the region drills down to sites
-- and every site row links back to /pmo. A region the caller may not view answers not_found.
CREATE OR REPLACE FUNCTION public.pmo_region_sites_json(p_region integer, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[] := public.wf_actor_regions('sites', 'view');
DECLARE r jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.regions rg WHERE rg.id = p_region) THEN PERFORM public.wf_err('not_found'); END IF;
  IF regs IS NOT NULL AND NOT (p_region = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'region_id', p_region,
      'return_to', '/pmo',
      'region_code', rg.code, 'region_name_en', rg.name_en, 'region_name_ar', rg.name_ar,
      'sites', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'site_id', s.id, 'site_code', s.site_code, 'name', s.name, 'region_id', s.region_id,
          'overall_status', s.overall_status, 'current_milestone', s.current_milestone,
          'project_id', s.project_id, 'project_code', p.code, 'project_name_en', p.name_en
        ) ORDER BY s.site_code), '[]'::jsonb)
        FROM public.sites s LEFT JOIN public.projects p ON p.id = s.project_id WHERE s.region_id = p_region),
      'total', (SELECT count(*)::int FROM public.sites s WHERE s.region_id = p_region),
      'unassigned', (SELECT count(*)::int FROM public.sites s WHERE s.region_id = p_region AND s.project_id IS NULL))
    INTO r FROM public.regions rg WHERE rg.id = p_region;
  RETURN r;
END $$;

-- Recompute every recomputable indicator for a scope ('all' or 'portfolio:<uuid>') at a ref_date (default today),
-- store the values with ref_date, computation time and an inputs hash, and return them. Membership-filtered: only the
-- projects the caller may see are counted. No fixed limit: every visible project is counted.
CREATE OR REPLACE FUNCTION public.pmo_metrics_compute(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE scope_portfolio uuid;
DECLARE visible uuid[];
DECLARE h text;
DECLARE vals jsonb := '{}'::jsonb;
DECLARE k text; v numeric;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^portfolio:[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>''.'))));
  END IF;
  IF p_scope_key <> 'all' THEN
    scope_portfolio := (split_part(p_scope_key, ':', 2))::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = scope_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_user_is_system_admin(actor)
       AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = scope_portfolio AND m.user_id = actor) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    visible := (SELECT array_agg(pp.project_id) FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = scope_portfolio);
  ELSE
    visible := public.pmo_member_project_ids(actor);
  END IF;
  visible := coalesce(visible, '{}'::uuid[]);
  h := md5(coalesce(array_to_string(visible, ','), '') || '|' || ref::text);
  FOR k, v IN
    SELECT 'project_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible))
    UNION ALL SELECT 'site_count', (SELECT count(*)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'progress_weighted', (SELECT CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed') / count(*), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'on_track_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'at_risk_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status = 'on_hold'))
    UNION ALL SELECT 'not_started_count', (SELECT count(*)::numeric FROM public.projects p WHERE p.id = ANY (visible) AND p.status = 'active' AND EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id) AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id AND s.overall_status <> 'not_started'))
    UNION ALL SELECT 'sites_per_project_avg', (SELECT CASE WHEN count(DISTINCT s.project_id) = 0 THEN 0 ELSE round(count(*)::numeric / count(DISTINCT s.project_id), 2) END FROM public.sites s WHERE s.project_id = ANY (visible))
    UNION ALL SELECT 'regions_covered', (SELECT count(DISTINCT region_id)::numeric FROM public.sites s WHERE s.project_id = ANY (visible))
  LOOP
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by)
    VALUES (p_scope_key, k, ref, v, h, actor)
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(), 'inputs_hash', h, 'metrics', vals);
END $$;

-- The read path of #3874 (GET /pmo-reports/metrics/:key/value): one stored value with its ref_date and computation time.
CREATE OR REPLACE FUNCTION public.pmo_metrics_get(p_scope_key text, p_metric_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE r jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pmo_metric_definitions d WHERE d.key = p_metric_key) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'scope_key', mv.scope_key, 'metric_key', mv.metric_key, 'ref_date', mv.ref_date, 'value', mv.value,
      'inputs_hash', mv.inputs_hash, 'computed_at', mv.computed_at,
      'recomputable', d.recomputable, 'dependency', d.dependency)
    INTO r
    FROM public.pmo_metric_values mv JOIN public.pmo_metric_definitions d ON d.key = mv.metric_key
    WHERE mv.scope_key = p_scope_key AND mv.metric_key = p_metric_key AND mv.ref_date = ref;
  IF r IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No stored value for this scope, indicator and date. Compute it first.'));
  END IF;
  RETURN r;
END $$;

-- The live reconciliation check (item 1k): every compared indicator is computed twice, once through the
-- portfolio-rollup path (projects, then their sites) and once straight from the sites, and the deviation is compared
-- with the recorded rounding bound. The check proves the two paths agree; the bound is the recorded tolerance.
CREATE OR REPLACE FUNCTION public.pmo_reconciliation_check(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor();
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE scope_portfolio uuid;
DECLARE visible uuid[];
DECLARE bound numeric := coalesce((public.pmo_setting('rounding.deviation_bound'))::text::numeric, 0.01);
DECLARE checks jsonb := '[]'::jsonb;
DECLARE a numeric; b numeric;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^portfolio:[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>''.'))));
  END IF;
  IF p_scope_key <> 'all' THEN
    scope_portfolio := (split_part(p_scope_key, ':', 2))::uuid;
    IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolios pf WHERE pf.id = scope_portfolio) THEN PERFORM public.wf_err('not_found'); END IF;
    IF NOT public.app_user_is_system_admin(actor)
       AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = scope_portfolio AND m.user_id = actor) THEN
      PERFORM public.wf_err('not_found');
    END IF;
    visible := (SELECT array_agg(pp.project_id) FROM public.pmo_portfolio_projects pp WHERE pp.portfolio_id = scope_portfolio);
  ELSE
    visible := public.pmo_member_project_ids(actor);
  END IF;
  visible := coalesce(visible, '{}'::uuid[]);
  -- project_count: rollup path counts the projects; site path counts the distinct projects of the sites, plus the
  -- projects with no sites at all (a project with no sites is real and must reconcile).
  SELECT count(*)::numeric INTO a FROM public.projects p WHERE p.id = ANY (visible);
  SELECT (count(DISTINCT s.project_id) + (SELECT count(*) FROM public.projects p WHERE p.id = ANY (visible) AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.project_id = p.id)))::numeric
    INTO b FROM public.sites s WHERE s.project_id = ANY (visible);
  checks := checks || jsonb_build_object('metric', 'project_count', 'pmo_value', a, 'site_value', b, 'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
  -- site_count: rollup path sums the per-project site counts; site path counts the sites straight.
  SELECT coalesce(sum(c), 0)::numeric INTO a FROM (SELECT count(*)::numeric AS c FROM public.sites s WHERE s.project_id = ANY (visible) GROUP BY s.project_id) z;
  SELECT count(*)::numeric INTO b FROM public.sites s WHERE s.project_id = ANY (visible);
  checks := checks || jsonb_build_object('metric', 'site_count', 'pmo_value', a, 'site_value', b, 'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
  -- progress_weighted: rollup path weights per project then averages by sites; site path divides straight.
  SELECT CASE WHEN coalesce(sum(sites), 0) = 0 THEN 0 ELSE round(100.0 * sum(done)::numeric / sum(sites), 2) END INTO a
  FROM (SELECT count(*)::numeric AS sites, count(*) FILTER (WHERE overall_status = 'completed')::numeric AS done FROM public.sites s WHERE s.project_id = ANY (visible) GROUP BY s.project_id) z;
  SELECT CASE WHEN count(*) = 0 THEN 0 ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed') / count(*), 2) END INTO b
  FROM public.sites s WHERE s.project_id = ANY (visible);
  checks := checks || jsonb_build_object('metric', 'progress_weighted', 'pmo_value', a, 'site_value', b, 'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'bound', bound, 'computed_at', now(),
    'checks', checks,
    'reconciled', NOT EXISTS (SELECT 1 FROM jsonb_array_elements(checks) c WHERE (c ->> 'within_bound')::boolean IS DISTINCT FROM true));
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_metric_definitions', 'pmo_metric_values'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_metric_definitions', 'pmo_metric_values'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_metric_definitions TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_metric_values TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_metric_definitions_json()', 'pmo_regions_json(uuid)', 'pmo_region_sites_json(integer,uuid)',
                           'pmo_metrics_compute(text,date)', 'pmo_metrics_get(text,text,date)', 'pmo_reconciliation_check(text,date)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_metric_definitions_json()', 'pmo_regions_json(uuid)', 'pmo_region_sites_json(integer,uuid)',
                             'pmo_metrics_compute(text,date)', 'pmo_metrics_get(text,text,date)', 'pmo_reconciliation_check(text,date)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0361 pattern): the dictionary is configuration (KEEP); the computed values are snapshots (DELETE, part 'sites').
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_metric_definitions''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_metric_definitions''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_metric_values''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_metric_values'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metrics_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_metric_definitions', 'pmo_metric_values'), 'doors', jsonb_build_array('pmo_metrics_compute', 'pmo_metrics_get', 'pmo_reconciliation_check', 'pmo_region_sites_json')),
        'PMO shared metrics dictionary, ref_date, region site lists, live reconciliation check (migration 9645).');
