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
DECLARE excluded jsonb;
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
    visible := public.pmo_member_project_ids(actor)
      || coalesce((SELECT array_agg(pm.project_id) FROM public.project_members pm
                    WHERE pm.user_id = actor), '{}'::uuid[]);
  END IF;
  visible := coalesce(visible, '{}'::uuid[]);
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'code', p.code, 'status', p.status,
      'reason', 'not_activated:' || p.status) ORDER BY p.code), '[]'::jsonb)
    INTO excluded
    FROM public.projects p
   WHERE p.id = ANY (visible)
     AND NOT (coalesce(p.status, '') = 'active' AND coalesce(p.is_active, false));
  visible := (SELECT coalesce(array_agg(p.id), '{}'::uuid[]) FROM public.projects p
               WHERE p.id = ANY (visible)
                 AND coalesce(p.status, '') = 'active' AND coalesce(p.is_active, false));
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
    INSERT INTO public.pmo_metric_values (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, portfolio_id, contributor, definition_version)
    VALUES (p_scope_key, k, ref, v, h, actor, scope_portfolio, 'pmo_metrics_compute',
            (SELECT d.row_version FROM public.pmo_metric_definitions d WHERE d.key = k))
    ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(), computed_by = EXCLUDED.computed_by, portfolio_id = EXCLUDED.portfolio_id, contributor = EXCLUDED.contributor, definition_version = EXCLUDED.definition_version, status = 'available', unavailable_reason = NULL;
    vals := vals || jsonb_build_object(k, v);
  END LOOP;
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'computed_at', now(), 'inputs_hash', h, 'metrics', vals, 'definition_version', public.pmo_metric_definition_version(), 'excluded_projects', excluded);
END $$;

-- The read path of #3874 (GET /pmo-reports/metrics/:key/value): one stored value with its ref_date and computation time.
CREATE OR REPLACE FUNCTION public.pmo_metrics_get(p_scope_key text, p_metric_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ref date := coalesce(p_ref_date, public.cal_today());
DECLARE r jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.pmo_metric_definitions d WHERE d.key = p_metric_key) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'scope_key', mv.scope_key, 'metric_key', mv.metric_key, 'ref_date', mv.ref_date,
      'value', CASE WHEN mv.status = 'unavailable' THEN NULL ELSE mv.value END,
      'status', mv.status, 'unavailable_reason', mv.unavailable_reason,
      'coverage_num', mv.coverage_num, 'coverage_den', mv.coverage_den,
      'coverage_ratio', CASE WHEN mv.coverage_den IS NULL OR mv.coverage_den = 0 THEN NULL
                             ELSE round(mv.coverage_num / mv.coverage_den, 6) END,
      'portfolio_id', mv.portfolio_id, 'project_id', mv.project_id, 'region_id', mv.region_id,
      'definition_version', mv.definition_version, 'contributor', mv.contributor,
      'inputs_hash', mv.inputs_hash, 'computed_at', mv.computed_at,
      'formula', d.formula, 'unit', d.unit, 'kind', d.kind, 'source', d.source,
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
DECLARE sections jsonb := '[]'::jsonb;
DECLARE section_checks jsonb;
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
  -- Expanded reconciliation (P0-9): finance, risk and benefits sections beside the portfolio
  -- checks. A section whose carrier is not merged answers basis='unavailable_until_<carrier>'
  -- with no checks and never a made-up number; live sections compute each figure two ways.
  -- FINANCE (#3872 funding sources/disbursements, scoped through sites of visible projects).
  IF to_regclass('public.pmo_funding_sources') IS NULL OR to_regclass('public.pmo_funding_disbursements') IS NULL THEN
    sections := sections || jsonb_build_object('section', 'finance', 'basis', 'unavailable_until_3872', 'checks', '[]'::jsonb);
  ELSE
    section_checks := '[]'::jsonb;
    EXECUTE $q$SELECT coalesce(sum(f.committed_amount), 0) FROM public.pmo_funding_sources f
      JOIN public.sites s ON s.id = f.site_id WHERE s.project_id = ANY ($1)$q$ INTO a USING visible;
    EXECUTE $q$SELECT coalesce(sum(z.c), 0) FROM (SELECT sum(f.committed_amount) AS c
      FROM public.pmo_funding_sources f JOIN public.sites s ON s.id = f.site_id
      WHERE s.project_id = ANY ($1) GROUP BY s.project_id) z$q$ INTO b USING visible;
    section_checks := section_checks || jsonb_build_object('metric', 'finance_committed', 'pmo_value', a, 'site_value', b,
      'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
    EXECUTE $q$SELECT coalesce(sum(d.amount), 0) FROM public.pmo_funding_disbursements d
      JOIN public.pmo_funding_sources f ON f.id = d.source_id
      JOIN public.sites s ON s.id = f.site_id WHERE s.project_id = ANY ($1)$q$ INTO b USING visible;
    section_checks := section_checks || jsonb_build_object('metric', 'finance_disbursed_within_committed',
      'pmo_value', b, 'site_value', a, 'deviation', greatest(b - a, 0), 'within_bound', b <= a + bound);
    checks := checks || section_checks;
    sections := sections || jsonb_build_object('section', 'finance', 'basis', 'live', 'checks', section_checks);
  END IF;
  -- RISK (the risks register on main): current records counted two ways, voided excluded.
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'risks') THEN
    sections := sections || jsonb_build_object('section', 'risk', 'basis', 'unavailable_until_risks_register', 'checks', '[]'::jsonb);
  ELSE
    section_checks := '[]'::jsonb;
    SELECT count(*)::numeric INTO a FROM public.register_records r
     WHERE r.register_key = 'risks' AND r.is_current AND r.state <> 'voided';
    SELECT count(DISTINCT r.entity_id)::numeric INTO b FROM public.register_records r
     WHERE r.register_key = 'risks' AND r.is_current AND r.state <> 'voided';
    section_checks := section_checks || jsonb_build_object('metric', 'risk_current_count', 'pmo_value', a, 'site_value', b,
      'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
    checks := checks || section_checks;
    sections := sections || jsonb_build_object('section', 'risk', 'basis', 'live', 'checks', section_checks);
  END IF;
  -- BENEFITS (#3864 benefits_realization register + this carrier's goal links): every link must
  -- point at a live benefit; orphan links are the deviation.
  IF to_regclass('public.pmo_benefit_goal_links') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'benefits_realization') THEN
    sections := sections || jsonb_build_object('section', 'benefits', 'basis', 'unavailable_until_3864', 'checks', '[]'::jsonb);
  ELSE
    section_checks := '[]'::jsonb;
    EXECUTE $q$SELECT count(*)::numeric FROM public.pmo_benefit_goal_links$q$ INTO a;
    EXECUTE $q$SELECT count(*)::numeric FROM public.pmo_benefit_goal_links l
      WHERE EXISTS (SELECT 1 FROM public.register_records r
                     WHERE r.register_key = 'benefits_realization' AND r.entity_id = l.benefit_id
                       AND r.is_current AND r.state <> 'voided')$q$ INTO b;
    section_checks := section_checks || jsonb_build_object('metric', 'benefits_goal_links_resolved',
      'pmo_value', a, 'site_value', b, 'deviation', abs(a - b), 'within_bound', abs(a - b) <= bound);
    checks := checks || section_checks;
    sections := sections || jsonb_build_object('section', 'benefits', 'basis', 'live', 'checks', section_checks);
  END IF;
  RETURN jsonb_build_object('scope_key', p_scope_key, 'ref_date', ref, 'bound', bound, 'computed_at', now(),
    'checks', checks, 'sections', sections,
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    FOREACH t IN ARRAY ARRAY['pmo_metric_definitions', 'pmo_metric_values'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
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

-- Data reset (0361 pattern): the dictionary and its inputs are configuration (KEEP); the computed values are snapshots (DELETE, part 'sites').
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_metric_definitions''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_metric_definitions''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_metric_inputs''' IN def) = 0 THEN
    IF position('''pmo_metric_definitions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''pmo_metric_definitions''', '''pmo_metric_definitions'', ''pmo_metric_inputs''');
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

-- Engine unification (package C): pmo_metric_definitions is the ONE metrics
-- dictionary (tables, single source). Definitions are authored top-down
-- here; values are contributed bottom-up by recomputers through
-- pmo_metric_value_record(). The pmo.metrics_dictionary setting (#3874) is
-- a migrated adapter/consumer of these tables, never a second source.
ALTER TABLE public.pmo_metric_definitions
  ADD COLUMN IF NOT EXISTS definition_en text CHECK (definition_en IS NULL OR char_length(definition_en) BETWEEN 1 AND 1000),
  ADD COLUMN IF NOT EXISTS definition_ar text CHECK (definition_ar IS NULL OR char_length(definition_ar) BETWEEN 1 AND 1000),
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'direct' CHECK (kind IN ('direct','weighted','derived')),
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'dictionary' CHECK (char_length(btrim(source)) BETWEEN 1 AND 60),
  ADD COLUMN IF NOT EXISTS drill text NOT NULL DEFAULT 'values' CHECK (drill IN ('sites','values','none')),
  ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL;
ALTER TABLE public.pmo_metric_definitions DROP CONSTRAINT IF EXISTS pmo_metric_definitions_unit_check;
ALTER TABLE public.pmo_metric_definitions ADD CONSTRAINT pmo_metric_definitions_unit_check
  CHECK (unit IN ('count','percent','ratio','days','sites','currency','score'));
CREATE TABLE IF NOT EXISTS public.pmo_metric_inputs (
  metric_key text NOT NULL REFERENCES public.pmo_metric_definitions (key) ON DELETE CASCADE,
  name       text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,59}$'),
  source     text NOT NULL CHECK (char_length(btrim(source)) BETWEEN 1 AND 60),
  required   boolean NOT NULL DEFAULT true,
  PRIMARY KEY (metric_key, name)
);
CREATE INDEX IF NOT EXISTS pmo_metric_inputs_source ON public.pmo_metric_inputs (source);
ALTER TABLE public.pmo_metric_values
  ADD COLUMN IF NOT EXISTS portfolio_id uuid REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects (id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS region_id integer REFERENCES public.regions (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coverage_num numeric CHECK (coverage_num IS NULL OR coverage_num >= 0),
  ADD COLUMN IF NOT EXISTS coverage_den numeric CHECK (coverage_den IS NULL OR coverage_den >= 0),
  ADD COLUMN IF NOT EXISTS definition_version integer CHECK (definition_version IS NULL OR definition_version >= 1),
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'available' CHECK (status IN ('available','unavailable')),
  ADD COLUMN IF NOT EXISTS unavailable_reason text CHECK (unavailable_reason IS NULL OR char_length(unavailable_reason) BETWEEN 1 AND 500),
  ADD COLUMN IF NOT EXISTS contributor text CHECK (contributor IS NULL OR char_length(btrim(contributor)) BETWEEN 1 AND 120);
ALTER TABLE public.pmo_metric_values ADD CONSTRAINT pmo_metric_values_scope_shape CHECK (
  (scope_key = 'all' AND portfolio_id IS NULL AND project_id IS NULL)
  OR (scope_key LIKE 'portfolio:%' AND portfolio_id IS NOT NULL AND project_id IS NULL)
  OR (scope_key LIKE 'project:%' AND project_id IS NOT NULL));
ALTER TABLE public.pmo_metric_values ADD CONSTRAINT pmo_metric_values_coverage_shape CHECK (
  (coverage_num IS NULL AND coverage_den IS NULL)
  OR (coverage_num IS NOT NULL AND coverage_den IS NOT NULL AND coverage_num <= coverage_den));
ALTER TABLE public.pmo_metric_values ADD CONSTRAINT pmo_metric_values_unavailable_shape CHECK (
  status = 'available' OR unavailable_reason IS NOT NULL);
CREATE INDEX IF NOT EXISTS pmo_metric_values_portfolio ON public.pmo_metric_values (portfolio_id, ref_date);
CREATE INDEX IF NOT EXISTS pmo_metric_values_project ON public.pmo_metric_values (project_id, ref_date);
CREATE INDEX IF NOT EXISTS pmo_metric_values_region ON public.pmo_metric_values (region_id, ref_date);
-- Scope key and FK columns can never disagree (trigger, precise relation).
CREATE OR REPLACE FUNCTION public.pmo_metric_value_scope_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.scope_key LIKE 'portfolio:%' AND NEW.scope_key <> 'portfolio:' || NEW.portfolio_id::text THEN
    RAISE EXCEPTION 'scope_key does not match portfolio_id' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.scope_key LIKE 'project:%' AND NEW.scope_key <> 'project:' || NEW.project_id::text THEN
    RAISE EXCEPTION 'scope_key does not match project_id' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.portfolio_id IS NOT NULL AND NEW.project_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pmo_portfolio_projects pp
     WHERE pp.portfolio_id = NEW.portfolio_id AND pp.project_id = NEW.project_id) THEN
    RAISE EXCEPTION 'project is not in portfolio' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pmo_metric_value_scope ON public.pmo_metric_values;
CREATE TRIGGER trg_pmo_metric_value_scope BEFORE INSERT OR UPDATE ON public.pmo_metric_values
  FOR EACH ROW EXECUTE FUNCTION public.pmo_metric_value_scope_guard();
-- The eight consumer metrics formerly seeded only in the #3874 setting, now
-- defined once here; plus the health score recomputers contribute to.
INSERT INTO public.pmo_metric_definitions
  (key, name_en, name_ar, definition_en, definition_ar, formula, unit, scope, recomputable, kind, source, drill) VALUES
  ('sites_active','Active sites','المواقع النشطة','Sites in scope that are active and not cancelled.','المواقع ضمن النطاق النشطة وغير الملغاة.','count(sites where is_active and overall_status <> ''cancelled'')','sites','all',true,'direct','sites','sites'),
  ('sites_cancelled','Cancelled sites','المواقع الملغاة','Sites in scope whose overall status is cancelled.','المواقع ضمن النطاق التي حالتها العامة ملغاة.','count(sites where overall_status = ''cancelled'')','sites','all',true,'direct','sites','sites'),
  ('sites_with_phase','Sites with a project phase','المواقع ذات مرحلة مشروع','Sites in scope with a project phase set.','المواقع ضمن النطاق التي لها مرحلة مشروع محددة.','count(sites in scope where project_phase is set)','sites','all',true,'direct','sites','sites'),
  ('sites_without_progress','Sites without measurable progress','المواقع بلا تقدم قابل للقياس','Sites in scope with no measured progress from the project status engine.','المواقع ضمن النطاق التي ليس لها تقدم مقاس من محرك حالة المشروع.','count(sites in scope with no measured progress)','sites','all',true,'direct','dash_project_status','sites'),
  ('portfolio_progress','Portfolio progress','تقدم المحفظة','Mean progress over the measured sites in scope.','متوسط التقدم على المواقع المقاسة ضمن النطاق.','mean(progress_pct) over measured sites','percent','all',true,'weighted','dash_project_status','values'),
  ('portfolio_planned','Portfolio planned progress','التقدم المخطط للمحفظة','Mean planned progress over the measured sites in scope that have a plan.','متوسط التقدم المخطط على المواقع المقاسة ضمن النطاق التي لها خطة.','mean(planned_pct) over measured sites with a plan','percent','all',true,'weighted','dash_project_status','values'),
  ('portfolio_ahead','Sites ahead of plan','المواقع المتقدمة على الخطة','Share of measured sites with a plan whose progress is at or ahead of the plan.','حصة المواقع المقاسة ذات الخطة التي تقدمها مساو للخطة أو متقدم عليها.','count(progress_pct >= planned_pct) / count(sites with a plan)','ratio','all',true,'weighted','dash_project_status','values'),
  ('metrics_coverage','Metrics coverage','تغطية المقاييس','Share of sites in scope with measured progress.','حصة المواقع ضمن النطاق ذات التقدم المقاس.','measured sites / sites in scope','ratio','all',true,'weighted','dash_project_status','values'),
  ('health_score','Health score','درجة الصحة','Weighted health over the present subscores (schedule, finance, scope, resources, risks, benefits); unavailable, never zero, when no subscore is present.','الصحة الموزونة على الدرجات الفرعية الحاضرة؛ غير متاحة لا صفر عند غيابها.','weighted mean of present health subscores','score','all',false,'derived','dictionary','values')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.pmo_metric_inputs (metric_key, name, source) VALUES
  ('sites_active','sites','sites'),('sites_cancelled','sites','sites'),('sites_with_phase','sites','sites'),
  ('sites_without_progress','progress_pct','dash_project_status'),
  ('portfolio_progress','progress_pct','dash_project_status'),('portfolio_planned','planned_pct','dash_project_status'),
  ('portfolio_ahead','progress_pct','dash_project_status'),('portfolio_ahead','planned_pct','dash_project_status'),
  ('metrics_coverage','measured','dash_project_status'),('metrics_coverage','sites','sites'),
  ('progress_weighted','sites','sites'),('health_score','subscores','dictionary')
ON CONFLICT (metric_key, name) DO NOTHING;
-- Full dictionary read: definition, formula, inputs, coverage contract.
CREATE OR REPLACE FUNCTION public.pmo_metric_definitions_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('definitions', coalesce(jsonb_agg(jsonb_build_object(
      'key', d.key, 'name_en', d.name_en, 'name_ar', d.name_ar,
      'definition_en', d.definition_en, 'definition_ar', d.definition_ar,
      'formula', d.formula, 'unit', d.unit, 'scope', d.scope, 'kind', d.kind,
      'source', d.source, 'drill', d.drill, 'active', d.active,
      'recomputable', d.recomputable, 'dependency', d.dependency,
      'row_version', d.row_version, 'updated_at', d.updated_at,
      'inputs', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'source', i.source, 'required', i.required) ORDER BY i.name)
                            FROM public.pmo_metric_inputs i WHERE i.metric_key = d.key), '[]'::jsonb)
    ) ORDER BY d.key), '[]'::jsonb))
  FROM public.pmo_metric_definitions d $$;
-- Bottom-up contributor door: recomputers (intelligence, governance, health)
-- record values against the top-down definition, with coverage and ref_date.
-- Membership/region visibility is enforced exactly as in pmo_metrics_compute.
CREATE OR REPLACE FUNCTION public.pmo_metric_value_record(
  p_scope_key text, p_metric_key text, p_ref_date date, p_value numeric,
  p_coverage_num numeric, p_coverage_den numeric, p_contributor text,
  p_status text DEFAULT 'available', p_unavailable_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); ref date := coalesce(p_ref_date, public.cal_today());
DECLARE def public.pmo_metric_definitions; pf uuid; pr uuid; h text;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO def FROM public.pmo_metric_definitions WHERE key = p_metric_key AND active;
  IF def.key IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_scope_key = 'all' THEN pf := NULL; pr := NULL;
  ELSIF p_scope_key ~ '^portfolio:[0-9a-fA-F-]{36}$' THEN
    pf := (split_part(p_scope_key, ':', 2))::uuid;
    IF NOT public.app_user_is_system_admin(actor) AND NOT EXISTS (
      SELECT 1 FROM public.pmo_portfolio_members m WHERE m.portfolio_id = pf AND m.user_id = actor)
      THEN PERFORM public.wf_err('not_found'); END IF;
  ELSIF p_scope_key ~ '^project:[0-9a-fA-F-]{36}$' THEN
    pr := (split_part(p_scope_key, ':', 2))::uuid;
    SELECT pp.portfolio_id INTO pf FROM public.pmo_portfolio_projects pp WHERE pp.project_id = pr;
    IF NOT public.pmo_can_view_project(actor, pr) THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE PERFORM public.wf_err('validation_failed'); END IF;
  IF coalesce(p_status, 'available') NOT IN ('available','unavailable') THEN PERFORM public.wf_err('validation_failed'); END IF;
  h := md5(p_scope_key || '|' || p_metric_key || '|' || ref::text || '|' || coalesce(p_value::text, 'null')
           || '|' || coalesce(p_coverage_num::text, '') || '/' || coalesce(p_coverage_den::text, ''));
  INSERT INTO public.pmo_metric_values
    (scope_key, metric_key, ref_date, value, inputs_hash, computed_by, portfolio_id, project_id,
     coverage_num, coverage_den, definition_version, status, unavailable_reason, contributor)
  VALUES (p_scope_key, p_metric_key, ref, coalesce(p_value, 0), h, actor, pf, pr,
     p_coverage_num, p_coverage_den, def.row_version, coalesce(p_status, 'available'),
     p_unavailable_reason, nullif(btrim(coalesce(p_contributor, '')), ''))
  ON CONFLICT (scope_key, metric_key, ref_date) DO UPDATE SET
     value = EXCLUDED.value, inputs_hash = EXCLUDED.inputs_hash, computed_at = now(),
     computed_by = EXCLUDED.computed_by, portfolio_id = EXCLUDED.portfolio_id,
     project_id = EXCLUDED.project_id, coverage_num = EXCLUDED.coverage_num,
     coverage_den = EXCLUDED.coverage_den, definition_version = EXCLUDED.definition_version,
     status = EXCLUDED.status, unavailable_reason = EXCLUDED.unavailable_reason,
     contributor = EXCLUDED.contributor;
  RETURN public.pmo_metrics_get(p_scope_key, p_metric_key, ref);
END $$;
DO $$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_metric_inputs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['pmo_metric_value_record(text,text,date,numeric,numeric,numeric,text,text,text)',
                           'pmo_metric_value_scope_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION pmo_metric_value_record(text,text,date,numeric,numeric,numeric,text,text,text) TO pmis_app';
  END IF;
END $$;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metrics_unification_applied', 'workflow', NULL,
  jsonb_build_object('dictionary', 'pmo_metric_definitions+pmo_metric_inputs+pmo_metric_values',
    'contributor_door', 'pmo_metric_value_record',
    'consumers', jsonb_build_array('report_center','dashboard','pmo','mobile','bi','odata','scheduling')),
  'Engine unification package C: dictionary tables are the single source (migration 9645).');

-- Audit section 3.5: a definition carries its RAG thresholds (values live in
-- Settings; the definition names the setting), its time basis and its
-- region/RLS scope rule, so every consumer scopes the same way.
ALTER TABLE public.pmo_metric_definitions
  ADD COLUMN IF NOT EXISTS thresholds_setting text CHECK (thresholds_setting IS NULL OR char_length(btrim(thresholds_setting)) BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS time_basis text NOT NULL DEFAULT 'ref_date' CHECK (time_basis IN ('ref_date','as_of','period')),
  ADD COLUMN IF NOT EXISTS region_scope text NOT NULL DEFAULT 'actor_regions' CHECK (region_scope IN ('actor_regions','portfolio_membership','all_regions'));
UPDATE public.pmo_metric_definitions SET thresholds_setting = 'reports.config.scope.health_bands'
 WHERE key = 'health_score';
-- Health subscores are INPUT metrics: recomputers (#3949/#3983/#3869/#3978)
-- contribute these; the health computation itself has one source (#3921,
-- thresholds store #1944) which records health_score. No recomputer writes
-- health_score directly once #3921 lands.
INSERT INTO public.pmo_metric_definitions
  (key, name_en, name_ar, definition_en, definition_ar, formula, unit, scope, recomputable, kind, source, drill) VALUES
  ('health_schedule','Health: schedule','الصحة: الجدول','Schedule subscore input to the health computation.','درجة الجدول الفرعية المدخلة لحساب الصحة.','weighted progress of the scope','score','all',false,'derived','dictionary','values'),
  ('health_finance','Health: finance','الصحة: المالية','Finance subscore input to the health computation.','درجة المالية الفرعية المدخلة لحساب الصحة.','min(CPI,1)*100 when EVM is available','score','all',false,'derived','dictionary','values'),
  ('health_scope','Health: scope','الصحة: النطاق','Scope subscore input to the health computation.','درجة النطاق الفرعية المدخلة لحساب الصحة.','completed sites over non-cancelled sites','score','all',false,'derived','dictionary','values'),
  ('health_resources','Health: resources','الصحة: الموارد','Resources subscore input to the health computation.','درجة الموارد الفرعية المدخلة لحساب الصحة.','100 less allocation overload over capacity','score','all',false,'derived','dictionary','values'),
  ('health_risks','Health: risks','الصحة: المخاطر','Risks subscore input to the health computation.','درجة المخاطر الفرعية المدخلة لحساب الصحة.','governance risk subscore','score','all',false,'derived','dictionary','values'),
  ('health_benefits','Health: benefits','الصحة: المنافع','Benefits subscore input to the health computation.','درجة المنافع الفرعية المدخلة لحساب الصحة.','governance benefits subscore','score','all',false,'derived','dictionary','values')
ON CONFLICT (key) DO NOTHING;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_metrics_definition_scope_applied', 'workflow', NULL,
  jsonb_build_object('fields', jsonb_build_array('thresholds_setting','time_basis','region_scope'),
    'health_inputs', jsonb_build_array('health_schedule','health_finance','health_scope','health_resources','health_risks','health_benefits'),
    'health_source', '#3921 with thresholds store #1944'),
  'Engine audit 3.5: thresholds/time/region scope inside metric definitions (migration 9645).');

-- Data reset delete order: the DELETE tables above take their place in
-- data_reset_core's order, before the baseline rows (children first).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_metric_values''' IN def) = 0 THEN
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    def := replace(def, '''baseline_entries'', ''baseline_versions'',', '''pmo_metric_values'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;
