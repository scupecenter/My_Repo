-- ============================================================================
-- 10122 — Report Center intelligence governance (R1-7, #837, #834): risk +
-- benefits + gates + resources (P1-4..P1-7). Stacked on R1-6 (PR #3949,
-- head 2b5fac6b): this branch starts from the R1-6 head, so it uses
-- report_intel_can_view / report_intel_site_ids / report_intel_metric and
-- wires the two health subscores R1-6 left null (risks, benefits) into
-- report_intel_compute_row (section 5 below). If R1-6's head changes its
-- row builder before merging, re-check section 5 against it.
--
-- What this builds
--   P1-4 risk intelligence: cross-project risk register + heatmaps + top
--     exposures + escalation + risk trend — from #3869 (pmo_risk_aggregation,
--     pmo_risk_exposure_now/trend, pmo_risk_exposure_snapshots).
--   P1-5 benefits intelligence: realization vs baseline and target +
--     portfolio rollup + review dates — from #3864 (the benefits_realization
--     and benefit_reviews registers) and J-1 9646 (pmo_benefit_reviews,
--     pmo_benefit_goal_links). There is no pmo_benefit_* read function in
--     #3864: the adapter reads the register tables directly.
--   P1-6 gate intelligence: gate decisions + readiness + evidence packs +
--     decision log (pass/hold/kill) — from #3871 (pmo_stage_gate_state,
--     pmo_stage_gate_decisions_json). The decision log is append-only in
--     #3871 and READ-ONLY here: this PR never writes a gate decision.
--   P1-7 resource intelligence: capacity heatmaps + allocation vs
--     availability + forecast capacity gaps — from #3868 (pmo_alloc_loads,
--     pmo_alloc_conflicts) and J-4 9695 (pmo_capacity_heatmaps_json,
--     pmo_resource_forecasts_json). The heatmap/forecast COMPUTE writers
--     are NOT called here: the center reads what PMO computed; creating a
--     forecast is a planning act, not a snapshot read.
--
-- How the dependencies land (hooks, not stubs)
--   #3869, #3864, #3871, #3868 and J-4 are open PRs, not on main, so every
--   PMO reference is guarded (to_regclass / pg_proc + dynamic SQL) and the
--   migration applies on main alone. While an adapter is absent its block
--   says available:false with reasons, and the health subscore keeps the
--   source 'pending_r1_7' — exactly what R1-6's tests assert — so R1-6
--   stays green after this migration lands. The risks/benefits subscores
--   are health INPUTS contributed to the one dictionary; the health score
--   itself is the one dashboard-rollup computation (#3921, banded by the
--   one thresholds store #1944), read through
--   report_intel_canonical_health and never recomputed here.
--
-- Formulas (documented, no hidden constants)
--   risks subscore (health): 100 - min(100, critical*15 + high*5 +
--     medium*2) over OPEN risks in scope; null when the scope has no risks
--     at all (an empty register is "no data", not "perfect").
--   benefits subscore (health): the mean realization_pct over benefits
--     with a computable percentage, clamped 0..100; realization_pct =
--     (realized - baseline) / (target - baseline) * 100; null when no
--     benefit in scope has baseline, target and realized values.
--   escalation: escalate when total_exposure >= exposure_crit OR any open
--     critical risk OR any overdue response.
--   resources subscore is NOT wired here: R1-6 already computes it from
--     the J-1 allocation_load_pct metric; the P1-7 block is informational
--     (loads, conflicts, heatmap, forecast) and does not override it.
--   Scope keys are R1-6's: 'all' | 'portfolio:<uuid>' |
--   'project:<uuid>' | 'site:<uuid>'. Visibility is R1-6's
--   report_intel_can_view. Regions passed to #3869 are the actor's
--   regions (wf_actor_regions when it exists, else NULL = no narrowing).
--
-- Settings: reports.intelligence_governance (seeded below, OFF by
-- default; the guarded setter is admin_set_reports_intelligence_governance).
-- ============================================================================

-- 1. Governance snapshots: one computed snapshot per scope per ref_date -----
CREATE TABLE IF NOT EXISTS public.report_governance_snapshots (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_key     text NOT NULL CHECK (scope_key = 'all' OR scope_key ~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$'),
  scope_kind    text NOT NULL CHECK (scope_kind IN ('all', 'portfolio', 'project', 'site')),
  ref_date      date NOT NULL,
  risk          jsonb NOT NULL DEFAULT '{}'::jsonb,
  benefits      jsonb NOT NULL DEFAULT '{}'::jsonb,
  gates         jsonb NOT NULL DEFAULT '{}'::jsonb,
  resources     jsonb NOT NULL DEFAULT '{}'::jsonb,
  sources       jsonb NOT NULL DEFAULT '{}'::jsonb,
  computed_by   uuid REFERENCES public.users (id),
  computed_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_key, ref_date)
);
CREATE INDEX IF NOT EXISTS report_governance_snapshots_scope ON public.report_governance_snapshots (scope_key, ref_date DESC);
CREATE INDEX IF NOT EXISTS report_governance_snapshots_date ON public.report_governance_snapshots (ref_date DESC);
COMMENT ON TABLE public.report_governance_snapshots IS
  'Computed governance snapshots (10122, R1-7): risk, benefits, gates and resources per scope per ref_date.';

ALTER TABLE public.report_governance_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_governance_snapshots FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.report_governance_snapshots;
CREATE POLICY rls_select ON public.report_governance_snapshots FOR SELECT USING (true);
DROP POLICY IF EXISTS rls_seed_write ON public.report_governance_snapshots;
CREATE POLICY rls_seed_write ON public.report_governance_snapshots FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- 2. Settings key (guarded, OFF by default) ----------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('reports.intelligence_governance',
        '{"version": 0, "enabled": false, "risk": {"exposure_warn": 100, "exposure_crit": 200, "top_n": 10, "trend_weeks": 12}, "benefits": {"realization_warn": 50, "review_due_days": 30}, "gates": {"due_days": 30}, "resources": {"load_warn": 85, "load_crit": 100, "forecast_horizon_weeks": 12}, "snapshot_retention_days": 365}'::jsonb,
        'Report Center intelligence governance (10122, R1-7, #837/#834): risk exposure thresholds, benefits realization warning and review window, gate window, resource load thresholds and forecast horizon, snapshot retention. OFF by default; the engine computes only while enabled. Changed only through admin_set_reports_intelligence_governance.',
        now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_reports_intelligence_governance ON public.settings;
DROP TRIGGER IF EXISTS b_settings_reports_intelligence_governance_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_reports_intelligence_governance_delete ON public.settings;
CREATE TRIGGER b_settings_reports_intelligence_governance BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'reports.intelligence_governance') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_reports_intelligence_governance_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'reports.intelligence_governance' OR NEW.key = 'reports.intelligence_governance') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_reports_intelligence_governance_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'reports.intelligence_governance') EXECUTE FUNCTION public.settings_guarded_keys();

-- 3. Guarded settings doors (R1-1 pattern) ------------------------------------
CREATE OR REPLACE FUNCTION public.reports_intelligence_governance_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'reports settings: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE settings.key = 'reports.intelligence_governance';
  RETURN s.value || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_reports_intelligence_governance(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v int; cur jsonb; nxt jsonb; errs jsonb := '[]'::jsonb; k text; n numeric;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'reports.intelligence_governance' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'reports.intelligence_governance');
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('', 'required', 'A settings object.'))));
  END IF;
  FOR k IN SELECT * FROM jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'risk', 'benefits', 'gates', 'resources', 'snapshot_retention_days') THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'Not a governance setting.');
    END IF;
  END LOOP;
  IF p_body ? 'enabled' AND jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.');
  END IF;
  -- Small validator: one section, integer keys with ranges.
  IF p_body ? 'risk' THEN
    IF jsonb_typeof(p_body -> 'risk') <> 'object' THEN
      errs := errs || public.reg_err_item('/risk', 'invalid', 'An object of risk thresholds.');
    ELSE
      FOR k IN SELECT * FROM jsonb_object_keys(p_body -> 'risk') LOOP
        IF k NOT IN ('exposure_warn', 'exposure_crit', 'top_n', 'trend_weeks') THEN
          errs := errs || public.reg_err_item('/risk/' || k, 'invalid', 'Not a risk setting.');
        ELSIF jsonb_typeof(p_body -> 'risk' -> k) <> 'number' OR (p_body -> 'risk' ->> k)::numeric <> trunc((p_body -> 'risk' ->> k)::numeric) THEN
          errs := errs || public.reg_err_item('/risk/' || k, 'invalid', 'A whole number.');
        ELSIF k IN ('exposure_warn', 'exposure_crit') AND (p_body -> 'risk' ->> k)::numeric NOT BETWEEN 0 AND 10000 THEN
          errs := errs || public.reg_err_item('/risk/' || k, 'out_of_range', 'From 0 to 10000.');
        ELSIF k = 'top_n' AND (p_body -> 'risk' ->> k)::numeric NOT BETWEEN 1 AND 25 THEN
          errs := errs || public.reg_err_item('/risk/top_n', 'out_of_range', 'From 1 to 25.');
        ELSIF k = 'trend_weeks' AND (p_body -> 'risk' ->> k)::numeric NOT BETWEEN 4 AND 52 THEN
          errs := errs || public.reg_err_item('/risk/trend_weeks', 'out_of_range', 'From 4 to 52.');
        END IF;
      END LOOP;
      IF (p_body -> 'risk' ? 'exposure_warn') AND (p_body -> 'risk' ? 'exposure_crit')
         AND (p_body -> 'risk' ->> 'exposure_crit')::numeric <= (p_body -> 'risk' ->> 'exposure_warn')::numeric THEN
        errs := errs || public.reg_err_item('/risk/exposure_crit', 'invalid', 'exposure_crit must be above exposure_warn.');
      END IF;
    END IF;
  END IF;
  IF p_body ? 'benefits' THEN
    IF jsonb_typeof(p_body -> 'benefits') <> 'object' THEN
      errs := errs || public.reg_err_item('/benefits', 'invalid', 'An object of benefits settings.');
    ELSE
      FOR k IN SELECT * FROM jsonb_object_keys(p_body -> 'benefits') LOOP
        IF k NOT IN ('realization_warn', 'review_due_days') THEN
          errs := errs || public.reg_err_item('/benefits/' || k, 'invalid', 'Not a benefits setting.');
        ELSIF jsonb_typeof(p_body -> 'benefits' -> k) <> 'number' OR (p_body -> 'benefits' ->> k)::numeric <> trunc((p_body -> 'benefits' ->> k)::numeric) THEN
          errs := errs || public.reg_err_item('/benefits/' || k, 'invalid', 'A whole number.');
        ELSIF k = 'realization_warn' AND (p_body -> 'benefits' ->> k)::numeric NOT BETWEEN 0 AND 100 THEN
          errs := errs || public.reg_err_item('/benefits/realization_warn', 'out_of_range', 'From 0 to 100.');
        ELSIF k = 'review_due_days' AND (p_body -> 'benefits' ->> k)::numeric NOT BETWEEN 1 AND 365 THEN
          errs := errs || public.reg_err_item('/benefits/review_due_days', 'out_of_range', 'From 1 to 365 days.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF p_body ? 'gates' THEN
    IF jsonb_typeof(p_body -> 'gates') <> 'object' THEN
      errs := errs || public.reg_err_item('/gates', 'invalid', 'An object of gate settings.');
    ELSE
      FOR k IN SELECT * FROM jsonb_object_keys(p_body -> 'gates') LOOP
        IF k NOT IN ('due_days') THEN
          errs := errs || public.reg_err_item('/gates/' || k, 'invalid', 'Not a gate setting.');
        ELSIF jsonb_typeof(p_body -> 'gates' -> k) <> 'number' OR (p_body -> 'gates' ->> k)::numeric <> trunc((p_body -> 'gates' ->> k)::numeric)
           OR (p_body -> 'gates' ->> k)::numeric NOT BETWEEN 1 AND 365 THEN
          errs := errs || public.reg_err_item('/gates/due_days', 'out_of_range', 'From 1 to 365 days.');
        END IF;
      END LOOP;
    END IF;
  END IF;
  IF p_body ? 'resources' THEN
    IF jsonb_typeof(p_body -> 'resources') <> 'object' THEN
      errs := errs || public.reg_err_item('/resources', 'invalid', 'An object of resource thresholds.');
    ELSE
      FOR k IN SELECT * FROM jsonb_object_keys(p_body -> 'resources') LOOP
        IF k NOT IN ('load_warn', 'load_crit', 'forecast_horizon_weeks') THEN
          errs := errs || public.reg_err_item('/resources/' || k, 'invalid', 'Not a resource setting.');
        ELSIF jsonb_typeof(p_body -> 'resources' -> k) <> 'number' OR (p_body -> 'resources' ->> k)::numeric <> trunc((p_body -> 'resources' ->> k)::numeric) THEN
          errs := errs || public.reg_err_item('/resources/' || k, 'invalid', 'A whole number.');
        ELSIF k IN ('load_warn', 'load_crit') AND (p_body -> 'resources' ->> k)::numeric NOT BETWEEN 0 AND 200 THEN
          errs := errs || public.reg_err_item('/resources/' || k, 'out_of_range', 'From 0 to 200.');
        ELSIF k = 'forecast_horizon_weeks' AND (p_body -> 'resources' ->> k)::numeric NOT BETWEEN 1 AND 52 THEN
          errs := errs || public.reg_err_item('/resources/forecast_horizon_weeks', 'out_of_range', 'From 1 to 52 weeks.');
        END IF;
      END LOOP;
      IF (p_body -> 'resources' ? 'load_warn') AND (p_body -> 'resources' ? 'load_crit')
         AND (p_body -> 'resources' ->> 'load_crit')::numeric <= (p_body -> 'resources' ->> 'load_warn')::numeric THEN
        errs := errs || public.reg_err_item('/resources/load_crit', 'invalid', 'load_crit must be above load_warn.');
      END IF;
    END IF;
  END IF;
  IF p_body ? 'snapshot_retention_days' THEN
    IF jsonb_typeof(p_body -> 'snapshot_retention_days') <> 'number' OR (p_body ->> 'snapshot_retention_days')::numeric <> trunc((p_body ->> 'snapshot_retention_days')::numeric)
       OR (p_body ->> 'snapshot_retention_days')::numeric NOT BETWEEN 30 AND 3650 THEN
      errs := errs || public.reg_err_item('/snapshot_retention_days', 'out_of_range', 'From 30 to 3650 days.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  nxt := jsonb_set(cur || p_body, '{version}', to_jsonb(v + 1));
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = now() WHERE key = 'reports.intelligence_governance';
  PERFORM public.log_audit_write('reports_intelligence_governance_update', 'setting', 'reports.intelligence_governance', cur, nxt, btrim(p_reason));
  RETURN public.reports_intelligence_governance_json();
END $$;

-- 4. Internal adapters ---------------------------------------------------------
-- The actor's regions for #3869's scope filter (wf_actor_regions when it
-- exists; NULL = no narrowing, and the scope's own portfolio/site filter
-- still applies inside the aggregation).
CREATE OR REPLACE FUNCTION public.report_gov_regions(p_actor uuid) RETURNS integer[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'wf_actor_regions' AND pg_function_is_visible(oid)) THEN RETURN NULL; END IF;
  BEGIN
    EXECUTE 'SELECT public.wf_actor_regions(''sites'', ''view'')' INTO regs;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  RETURN regs;
END $$;

-- The portfolio a project (or a site's project) belongs to, or NULL.
CREATE OR REPLACE FUNCTION public.report_gov_portfolio_of(p_scope_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; id uuid; pid uuid;
BEGIN
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  IF kind = 'portfolio' THEN RETURN (split_part(p_scope_key, ':', 2))::uuid; END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NULL THEN RETURN NULL; END IF;
  IF kind = 'project' THEN
    BEGIN
      EXECUTE 'SELECT pp.portfolio_id FROM public.pmo_portfolio_projects pp WHERE pp.project_id = $1 LIMIT 1' INTO pid
        USING (split_part(p_scope_key, ':', 2))::uuid;
    EXCEPTION WHEN OTHERS THEN pid := NULL; END;
    RETURN pid;
  END IF;
  RETURN NULL;
END $$;

-- Risk block (P1-4): #3869 aggregation + trend + escalation. --------------
CREATE OR REPLACE FUNCTION public.report_gov_risk_block(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; pid uuid; sid uuid; regs integer[]; agg jsonb; tr jsonb;
  crit int := 0; high int := 0; med int := 0; tot_exp int := 0; open_tot int := 0; overdue int := 0;
  score numeric; esc boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_risk_aggregation' AND pg_function_is_visible(oid)) THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('pmo_risk_absent'),
      'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7'));
  END IF;
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  pid := public.report_gov_portfolio_of(p_scope_key);
  IF kind = 'site' THEN sid := (split_part(p_scope_key, ':', 2))::uuid; END IF;
  regs := public.report_gov_regions(p_actor);
  BEGIN
    EXECUTE 'SELECT public.pmo_risk_aggregation($1, $2, $3, $4)' INTO agg
      USING pid, sid, regs, coalesce((p_cfg -> 'risk' ->> 'top_n')::int, 10);
    EXECUTE 'SELECT public.pmo_risk_exposure_trend($1, $2, $3, $4)' INTO tr
      USING pid, sid, regs, coalesce((p_cfg -> 'risk' ->> 'trend_weeks')::int, 12);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('risk_read_failed'),
      'subscore', jsonb_build_object('value', NULL, 'source', 'pmo_risk'));
  END;
  IF agg IS NULL OR NOT coalesce((agg ->> 'available')::boolean, false) THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('risk_unavailable'),
      'subscore', jsonb_build_object('value', NULL, 'source', 'pmo_risk'));
  END IF;
  crit := coalesce(((agg -> 'portfolio' -> 'by_band' ->> 'critical')::int), 0);
  high := coalesce(((agg -> 'portfolio' -> 'by_band' ->> 'high')::int), 0);
  med := coalesce(((agg -> 'portfolio' -> 'by_band' ->> 'medium')::int), 0);
  tot_exp := coalesce((agg -> 'portfolio' ->> 'total_exposure')::int, 0);
  open_tot := coalesce((agg -> 'portfolio' ->> 'open_total')::int, 0);
  overdue := coalesce((agg -> 'responses' ->> 'overdue_total')::int, 0);
  IF open_tot = 0 THEN score := NULL;
  ELSE score := greatest(0, least(100, 100 - (crit * 15 + high * 5 + med * 2))); END IF;
  esc := tot_exp >= coalesce((p_cfg -> 'risk' ->> 'exposure_crit')::int, 200) OR crit > 0 OR overdue > 0;
  RETURN jsonb_build_object('available', true, 'as_of', agg ->> 'as_of',
    'portfolio', agg -> 'portfolio', 'sites', coalesce(agg -> 'sites', '[]'::jsonb),
    'top_risks', coalesce(agg -> 'top_risks', '[]'::jsonb),
    'responses', coalesce(agg -> 'responses', '{}'::jsonb), 'trend', coalesce(tr, '{}'::jsonb),
    'escalation', jsonb_build_object('escalate', esc, 'critical_open', crit, 'overdue_responses', overdue,
      'total_exposure', tot_exp, 'exposure_crit', coalesce((p_cfg -> 'risk' ->> 'exposure_crit')::int, 200)),
    'subscore', jsonb_build_object('value', score, 'source', 'pmo_risk'));
END $$;

-- Benefits block (P1-5): #3864 registers + J-1 9646 reviews/goal links. ----
CREATE OR REPLACE FUNCTION public.report_gov_benefits_block(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; pid uuid; pcode text; site_ids uuid[]; regs integer[];
  br record; b numeric; t numeric; rv numeric; pct numeric; vals numeric[] := '{}'::numeric[];
  n int := 0; n_ok int := 0; tot_t numeric := 0; tot_r numeric := 0; due int := 0; overdue int := 0;
  items jsonb := '[]'::jsonb; mean_pct numeric; score numeric; linked int := 0; have_reviews boolean; have_ben boolean := false;
  eids uuid[] := '{}'::uuid[];
BEGIN
  IF to_regclass('public.register_definitions') IS NULL OR to_regclass('public.register_records') IS NULL THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('benefits_register_absent'),
      'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7'));
  END IF;
  BEGIN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = ''benefits_realization'')' INTO have_ben;
  EXCEPTION WHEN OTHERS THEN have_ben := false; END;
  IF NOT have_ben THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('benefits_register_absent'),
      'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7'));
  END IF;
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  pid := public.report_gov_portfolio_of(p_scope_key);
  site_ids := public.report_intel_site_ids(p_scope_key, p_actor);
  regs := public.report_gov_regions(p_actor);
  have_reviews := to_regclass('public.pmo_benefit_reviews') IS NOT NULL;
  IF pid IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT code FROM public.pmo_portfolios WHERE id = $1' INTO pcode USING pid;
    EXCEPTION WHEN OTHERS THEN pcode := NULL; END;
  END IF;
  FOR br IN
    SELECT rr.id, rr.entity_id, rr.site_id, rr.data
      FROM public.register_records rr
     WHERE rr.register_key = 'benefits_realization' AND rr.is_current AND rr.state <> 'voided'
       AND (kind = 'all' OR rr.site_id = ANY (site_ids) OR (pcode IS NOT NULL AND rr.data ->> 'portfolio_code' = pcode))
       AND (regs IS NULL OR rr.is_global OR rr.region_id = ANY (regs))
     ORDER BY rr.data ->> 'benefit_code'
  LOOP
    n := n + 1;
    eids := array_append(eids, br.entity_id);
    b := CASE WHEN (br.data ->> 'baseline_value') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (br.data ->> 'baseline_value')::numeric ELSE NULL END;
    t := CASE WHEN (br.data ->> 'target_value') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (br.data ->> 'target_value')::numeric ELSE NULL END;
    rv := NULL;
    IF have_reviews THEN
      BEGIN
        EXECUTE 'SELECT realized_value FROM public.pmo_benefit_reviews WHERE benefit_id = $1 ORDER BY created_at DESC LIMIT 1' INTO rv USING br.entity_id;
      EXCEPTION WHEN OTHERS THEN rv := NULL; END;
    END IF;
    IF rv IS NULL THEN
      rv := CASE WHEN (br.data ->> 'realized_value') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (br.data ->> 'realized_value')::numeric ELSE NULL END;
    END IF;
    pct := NULL;
    IF b IS NOT NULL AND t IS NOT NULL AND rv IS NOT NULL AND t <> b THEN
      pct := round((rv - b) / (t - b) * 100, 2);
      vals := vals || pct;
      n_ok := n_ok + 1;
      tot_t := tot_t + t;
      tot_r := tot_r + rv;
    END IF;
    IF br.data ->> 'next_review_date' IS NOT NULL AND (br.data ->> 'next_review_date')::date <= p_ref_date + coalesce((p_cfg -> 'benefits' ->> 'review_due_days')::int, 30) THEN
      due := due + 1;
      IF (br.data ->> 'next_review_date')::date < p_ref_date THEN overdue := overdue + 1; END IF;
    END IF;
    items := items || jsonb_build_object('entity_id', br.entity_id, 'benefit_code', br.data ->> 'benefit_code',
      'title', br.data ->> 'title', 'status', br.data ->> 'status', 'baseline_value', b, 'target_value', t,
      'realized_value', rv, 'realization_pct', pct, 'next_review_date', br.data ->> 'next_review_date',
      'portfolio_code', br.data ->> 'portfolio_code');
  END LOOP;
  IF n_ok > 0 THEN
    mean_pct := round((SELECT avg(v) FROM unnest(vals) v), 2);
    score := greatest(0, least(100, mean_pct));
  END IF;
  IF to_regclass('public.pmo_benefit_goal_links') IS NOT NULL AND n > 0 THEN
    BEGIN
      EXECUTE 'SELECT count(DISTINCT benefit_id) FROM public.pmo_benefit_goal_links WHERE benefit_id = ANY ($1)' INTO linked USING eids;
    EXCEPTION WHEN OTHERS THEN linked := 0; END;
  END IF;
  RETURN jsonb_build_object('available', true, 'as_of', p_ref_date,
    'benefits_total', n, 'with_realization', n_ok,
    'total_target', round(tot_t, 2), 'total_realized', round(tot_r, 2),
    'mean_realization_pct', mean_pct, 'realization_warn', coalesce((p_cfg -> 'benefits' ->> 'realization_warn')::int, 50),
    'reviews_due', due, 'reviews_overdue', overdue,
    'goal_linked_benefits', linked,
    'items', items,
    'subscore', jsonb_build_object('value', score, 'source', 'pmo_benefits'));
END $$;

-- Gates block (P1-6): #3871 state + append-only decision log, read-only. ---
CREATE OR REPLACE FUNCTION public.report_gov_gates_block(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; site_ids uuid[]; proj_ids uuid[] := '{}'::uuid[]; pid uuid;
  subjects jsonb := '[]'::jsonb; st jsonb; n int := 0; n_done int := 0; n_killed int := 0; n_held int := 0;
  skipped int := 0; truncated boolean := false; decisions jsonb := '[]'::jsonb; cur jsonb := '[]'::jsonb;
  subj_kind text; subj_id uuid; s record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_stage_gate_state' AND pg_function_is_visible(oid)) THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('pmo_gates_absent'));
  END IF;
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  site_ids := public.report_intel_site_ids(p_scope_key, p_actor);
  IF kind = 'portfolio' THEN
    pid := (split_part(p_scope_key, ':', 2))::uuid;
    IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT coalesce(array_agg(project_id), ''{}''::uuid[]) FROM public.pmo_portfolio_projects WHERE portfolio_id = $1' INTO proj_ids USING pid;
      EXCEPTION WHEN OTHERS THEN proj_ids := '{}'::uuid[]; END;
    END IF;
  ELSIF kind = 'project' THEN
    proj_ids := ARRAY[(split_part(p_scope_key, ':', 2))::uuid];
  END IF;
  FOR s IN
    SELECT 'project' AS k, u.id FROM unnest(proj_ids) AS u(id)
    UNION ALL
    SELECT 'site' AS k, u.id FROM unnest(site_ids) AS u(id)
  LOOP
    n := n + 1;
    IF n > 50 THEN truncated := true; CONTINUE; END IF;
    subj_kind := s.k; subj_id := s.id;
    BEGIN
      EXECUTE 'SELECT public.pmo_stage_gate_state($1, $2)' INTO st USING subj_kind, subj_id;
    EXCEPTION WHEN OTHERS THEN
      skipped := skipped + 1;
      CONTINUE;
    END;
    IF st IS NULL THEN skipped := skipped + 1; CONTINUE; END IF;
    IF (st ->> 'status') = 'complete' THEN n_done := n_done + 1; END IF;
    IF (st ->> 'status') = 'killed' THEN n_killed := n_killed + 1; END IF;
    IF (st ->> 'status') = 'held' THEN n_held := n_held + 1; END IF;
    subjects := subjects || jsonb_build_object('subject_kind', subj_kind, 'subject_id', subj_id,
      'status', st ->> 'status', 'current_gate_key', st ->> 'current_gate_key',
      'gates', coalesce(st -> 'gates', '[]'::jsonb));
    decisions := decisions || coalesce(st -> 'decisions', '[]'::jsonb);
    IF st ->> 'current_gate_key' IS NOT NULL THEN
      cur := cur || jsonb_build_object('subject_kind', subj_kind, 'subject_id', subj_id,
        'current_gate_key', st ->> 'current_gate_key', 'status', st ->> 'status');
    END IF;
  END LOOP;
  decisions := (SELECT coalesce(jsonb_agg(e ORDER BY (e ->> 'decided_at') DESC NULLS LAST), '[]'::jsonb)
                  FROM (SELECT value AS e FROM jsonb_array_elements(decisions)
                         ORDER BY (value ->> 'decided_at') DESC NULLS LAST LIMIT 50) x);
  RETURN jsonb_build_object('available', true, 'as_of', p_ref_date,
    'subjects_total', n, 'subjects_checked', n - skipped, 'subjects_skipped', skipped, 'truncated', truncated,
    'status_counts', jsonb_build_object('complete', n_done, 'killed', n_killed, 'held', n_held,
      'in_flight', greatest(n - skipped - n_done - n_killed - n_held, 0)),
    'readiness_pct', CASE WHEN n - skipped > 0 THEN round(100.0 * n_done / (n - skipped), 2) ELSE NULL END,
    'current_gates', cur, 'latest_decisions', decisions, 'subjects', subjects);
END $$;

-- Resources block (P1-7): #3868 loads/conflicts + J-4 heatmaps/forecasts. --
CREATE OR REPLACE FUNCTION public.report_gov_resources_block(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; pid uuid; site_ids uuid[]; regions int[];
  horizon int; from_d date; to_d date; loads jsonb := '[]'::jsonb; conf jsonb := '[]'::jsonb;
  rg int; l jsonb; c jsonb; over_n int := 0; tight_n int := 0; rows_n int := 0;
  tot_alloc numeric := 0; tot_cap numeric := 0; mean_load numeric;
  hm jsonb; fc jsonb; have_alloc boolean; have_hm boolean; have_fc boolean;
BEGIN
  have_alloc := EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_alloc_loads' AND pg_function_is_visible(oid));
  IF NOT have_alloc THEN
    RETURN jsonb_build_object('available', false, 'reasons', jsonb_build_array('pmo_allocation_absent'));
  END IF;
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  pid := public.report_gov_portfolio_of(p_scope_key);
  site_ids := public.report_intel_site_ids(p_scope_key, p_actor);
  SELECT coalesce(array_agg(DISTINCT region_id), '{}'::int[]) INTO regions FROM public.sites WHERE id = ANY (site_ids);
  horizon := coalesce((p_cfg -> 'resources' ->> 'forecast_horizon_weeks')::int, 12);
  from_d := p_ref_date;
  to_d := p_ref_date + horizon * 7;
  FOREACH rg IN ARRAY coalesce(regions, '{}'::int[]) LOOP
    BEGIN
      EXECUTE 'SELECT public.pmo_alloc_loads($1, $2, $3, NULL)' INTO l USING rg, from_d, to_d;
      EXECUTE 'SELECT public.pmo_alloc_conflicts($1, $2, $3)' INTO c USING rg, from_d, to_d;
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;
    loads := loads || coalesce(l, '[]'::jsonb);
    conf := conf || coalesce(c -> 'items', '[]'::jsonb);
  END LOOP;
  SELECT count(*) FILTER (WHERE (v ->> 'status') = 'over'), count(*) FILTER (WHERE (v ->> 'status') = 'tight'),
         count(*), coalesce(sum((v ->> 'allocated_hours')::numeric), 0), coalesce(sum((v ->> 'capacity_hours')::numeric), 0)
    INTO over_n, tight_n, rows_n, tot_alloc, tot_cap FROM jsonb_array_elements(loads) v;
  mean_load := CASE WHEN tot_cap > 0 THEN round(tot_alloc / tot_cap * 100, 2) ELSE NULL END;
  loads := (SELECT coalesce(jsonb_agg(e ORDER BY (e ->> 'load_pct')::numeric DESC NULLS LAST), '[]'::jsonb)
              FROM (SELECT value AS e FROM jsonb_array_elements(loads)
                     ORDER BY (value ->> 'load_pct')::numeric DESC NULLS LAST LIMIT 25) x);
  conf := (SELECT coalesce(jsonb_agg(e ORDER BY (e ->> 'load_pct')::numeric DESC NULLS LAST), '[]'::jsonb)
             FROM (SELECT value AS e FROM jsonb_array_elements(conf)
                    ORDER BY (value ->> 'load_pct')::numeric DESC NULLS LAST LIMIT 10) x);
  have_hm := EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_capacity_heatmaps_json' AND pg_function_is_visible(oid));
  have_fc := EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_resource_forecasts_json' AND pg_function_is_visible(oid));
  hm := NULL; fc := NULL;
  IF pid IS NOT NULL AND have_hm THEN
    BEGIN
      EXECUTE 'SELECT public.pmo_capacity_heatmaps_json($1, $2)' INTO hm USING p_actor, pid;
      hm := hm -> 'heatmaps' -> 0;
    EXCEPTION WHEN OTHERS THEN hm := NULL; END;
  END IF;
  IF pid IS NOT NULL AND have_fc THEN
    BEGIN
      EXECUTE 'SELECT public.pmo_resource_forecasts_json($1, $2)' INTO fc USING p_actor, pid;
      fc := fc -> 'forecasts' -> 0;
    EXCEPTION WHEN OTHERS THEN fc := NULL; END;
  END IF;
  RETURN jsonb_build_object('available', true, 'as_of', p_ref_date, 'horizon_weeks', horizon,
    'window', jsonb_build_object('from', from_d, 'to', to_d),
    'person_weeks', rows_n, 'over_count', over_n, 'tight_count', tight_n,
    'total_allocated_hours', round(tot_alloc, 2), 'total_capacity_hours', round(tot_cap, 2), 'mean_load_pct', mean_load,
    'top_loads', loads, 'forecast_gaps', conf,
    'heatmap', jsonb_build_object('present', hm IS NOT NULL, 'ref_date', CASE WHEN hm IS NULL THEN NULL ELSE hm ->> 'ref_date' END,
      'basis', CASE WHEN hm IS NULL THEN NULL ELSE hm ->> 'basis' END, 'bucket_jsonb', CASE WHEN hm IS NULL THEN NULL ELSE hm -> 'bucket_jsonb' END),
    'forecast', jsonb_build_object('present', fc IS NOT NULL, 'horizon_weeks', CASE WHEN fc IS NULL THEN NULL ELSE (fc ->> 'horizon_weeks')::int END,
      'basis', CASE WHEN fc IS NULL THEN NULL ELSE fc ->> 'basis' END, 'forecast_jsonb', CASE WHEN fc IS NULL THEN NULL ELSE fc -> 'forecast_jsonb' END));
END $$;

-- The two health subscores R1-6 left null, from the stored snapshot when
-- one exists for the scope and date, else computed in memory (no store).
CREATE OR REPLACE FUNCTION public.report_governance_health_subscores(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb; r public.report_governance_snapshots;
  rb jsonb; bb jsonb; ref date;
BEGIN
  ref := coalesce(p_ref_date, CURRENT_DATE);
  SELECT * INTO r FROM public.report_governance_snapshots
   WHERE scope_key = p_scope_key AND ref_date <= ref ORDER BY ref_date DESC LIMIT 1;
  IF r.id IS NOT NULL THEN
    RETURN jsonb_build_object('risks', coalesce(r.risk -> 'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7')),
      'benefits', coalesce(r.benefits -> 'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7')));
  END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'reports.intelligence_governance');
  IF cfg IS NULL THEN cfg := '{"risk": {"top_n": 10, "trend_weeks": 12, "exposure_crit": 200}, "benefits": {"review_due_days": 30}, "resources": {"forecast_horizon_weeks": 12}}'::jsonb; END IF;
  rb := public.report_gov_risk_block(p_scope_key, ref, cfg, actor);
  bb := public.report_gov_benefits_block(p_scope_key, ref, cfg, actor);
  RETURN jsonb_build_object('risks', coalesce(rb -> 'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7')),
    'benefits', coalesce(bb -> 'subscore', jsonb_build_object('value', NULL, 'source', 'pending_r1_7')));
END $$;


-- The one health computation, read — never recomputed here. 'all' is the
-- dashboard rollup's own health (dash_overview, the computation behind
-- GET /dashboard/health #3921, banded by the health_score context of the
-- one thresholds store #1944); a site's score is its region score as
-- snapshotted by the health history (#3978) when that has landed. A
-- project/portfolio has no canonical score of its own yet: the snapshot
-- says unknown with source 'canonical_unavailable' and this engine only
-- contributes the subscore inputs (schedule/finance/scope/resources/
-- risks/benefits) to the one dictionary. Band vocabulary maps
-- green/amber/red to on_track/at_risk/off_track; no band edge lives here.
CREATE OR REPLACE FUNCTION public.report_intel_canonical_health(p_scope_key text, p_ref_date date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; ref date; ov jsonb; h jsonb; score numeric; band text; src text := 'canonical_unavailable';
BEGIN
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  IF kind = 'all' THEN
    BEGIN
      ov := public.dash_overview(ref, NULL::integer, NULL::text, NULL::text, NULL::text, true, NULL::text);
    EXCEPTION WHEN OTHERS THEN
      ov := NULL;
    END;
    h := ov -> 'health';
    score := (h ->> 'score')::numeric;
    band := CASE h ->> 'band' WHEN 'green' THEN 'on_track' WHEN 'amber' THEN 'at_risk' WHEN 'red' THEN 'off_track' END;
    IF score IS NOT NULL AND band IS NOT NULL THEN src := 'dashboard_rollup'; ELSE score := NULL; band := NULL; END IF;
  ELSIF kind = 'site' AND to_regclass('public.site_health_history') IS NOT NULL THEN
    BEGIN
      EXECUTE 'SELECT score::numeric, band FROM public.site_health_history WHERE site_id = $1 AND computed_date <= $2 ORDER BY computed_date DESC LIMIT 1'
        INTO score, band USING (split_part(p_scope_key, ':', 2))::uuid, ref;
    EXCEPTION WHEN OTHERS THEN
      score := NULL; band := NULL;
    END;
    band := CASE band WHEN 'green' THEN 'on_track' WHEN 'amber' THEN 'at_risk' WHEN 'red' THEN 'off_track' END;
    IF score IS NOT NULL AND band IS NOT NULL THEN src := 'site_health_history'; ELSE score := NULL; band := NULL; END IF;
  END IF;
  RETURN jsonb_build_object('score', score, 'band', coalesce(band, 'unknown'), 'source', src);
END $$;

-- The stored intelligence snapshot serves health_source from its sources
-- (10121's reader, kept identical when 10121 lands first).
CREATE OR REPLACE FUNCTION public.report_intel_snapshot_json(r public.report_intelligence_snapshots) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('scope_key', r.scope_key, 'scope_kind', r.scope_kind, 'ref_date', r.ref_date,
    'computed_at', r.computed_at, 'computed_by', r.computed_by, 'health_score', r.health_score,
    'health_band', r.health_band, 'health_source', r.sources ->> 'health',
    'subscores', r.subscores, 'evm', r.evm, 'monte_carlo', r.monte_carlo,
    'portfolio', r.portfolio, 'sources', r.sources)
$$;

-- 5. Wiring (10122 redefines 10121's row builder): the risks/benefits
--    subscores now come from report_governance_health_subscores, as health
--    inputs. The health score is the canonical read; no weighted mean and
--    no health bands/weights live here. A stored snapshot keeps its old
--    subscores until it is recomputed. ----
CREATE OR REPLACE FUNCTION public.report_intel_compute_row(p_scope_key text, p_ref_date date, p_cfg jsonb, p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE kind text; ref date; site_ids uuid[]; n int := 0;
  sched numeric; sched_src text := 'none'; fin numeric; scope_s numeric; res numeric; load numeric;
  health numeric; band text; canon jsonb;
  evm jsonb; mc jsonb := jsonb_build_object('available', false, 'reasons', jsonb_build_array('no_portfolio'));
  pf jsonb := '{}'::jsonb; sources jsonb; pid uuid;
  gov jsonb; risks_v numeric; risks_src text; benefits_v numeric; benefits_src text;
BEGIN
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  site_ids := public.report_intel_site_ids(p_scope_key, p_actor);
  n := coalesce(array_length(site_ids, 1), 0);
  -- Schedule: the J-1 metric wins; otherwise the main task tables.
  sched := public.report_intel_metric(p_scope_key, 'progress_weighted', ref);
  IF sched IS NOT NULL THEN sched_src := 'pmo_metric'; END IF;
  IF sched IS NULL AND n > 0 THEN
    SELECT CASE WHEN count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')) = 0 THEN NULL
      ELSE round(100.0 * count(*) FILTER (WHERE td.counts_toward_milestone AND t.state = 'approved')
        / count(*) FILTER (WHERE td.counts_toward_milestone AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')), 2) END
      INTO sched
      FROM public.task_instances t JOIN public.task_definitions td ON td.id = t.task_def_id
     WHERE t.site_id = ANY (site_ids);
    IF sched IS NOT NULL THEN sched_src := 'main_tasks'; END IF;
  END IF;
  -- Scope: completed sites over active sites.
  IF n > 0 THEN
    SELECT CASE WHEN count(*) FILTER (WHERE overall_status <> 'cancelled') = 0 THEN NULL
      ELSE round(100.0 * count(*) FILTER (WHERE overall_status = 'completed')
        / count(*) FILTER (WHERE overall_status <> 'cancelled'), 2) END
      INTO scope_s FROM public.sites s WHERE s.id = ANY (site_ids);
  END IF;
  -- Finance + EVM (J-3 only; without it there is no finance score).
  evm := public.report_intel_evm_for_sites(site_ids, ref, coalesce((p_cfg ->> 's_curve_points')::int, 12));
  IF (evm ->> 'available')::boolean AND (evm ->> 'cpi') IS NOT NULL THEN
    fin := least((evm ->> 'cpi')::numeric, 1) * 100;
  END IF;
  -- Resources: the J-1 allocation-load metric (#3868 feed); 100 while the
  -- load is at or under capacity, then down one point per point over.
  load := public.report_intel_metric(p_scope_key, 'allocation_load_pct', ref);
  IF load IS NOT NULL THEN res := greatest(0, least(100, 100 - greatest(load - 100, 0))); END IF;
  -- Risks / benefits (10122, R1-7): the governance subscores when their
  -- adapters exist; 'pending_r1_7' while they have not landed.
  gov := public.report_governance_health_subscores(p_scope_key, ref);
  risks_v := (gov -> 'risks' ->> 'value')::numeric; risks_src := gov -> 'risks' ->> 'source';
  benefits_v := (gov -> 'benefits' ->> 'value')::numeric; benefits_src := gov -> 'benefits' ->> 'source';
  -- Health: the one computation, read. The subscores above are inputs
  -- contributed to the one dictionary; they are never averaged here.
  canon := public.report_intel_canonical_health(p_scope_key, ref);
  health := (canon ->> 'score')::numeric;
  band := canon ->> 'band';
  -- Portfolio block + Monte Carlo (portfolio scope only).
  IF kind = 'portfolio' THEN
    pid := (split_part(p_scope_key, ':', 2))::uuid;
    pf := public.report_intel_portfolio_block(pid, ref, p_cfg, p_actor);
    mc := public.report_intel_monte_carlo(pid);
  ELSIF kind = 'project' THEN
    IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
      BEGIN
        EXECUTE 'SELECT pp.portfolio_id FROM public.pmo_portfolio_projects pp WHERE pp.project_id = $1 LIMIT 1' INTO pid
          USING (split_part(p_scope_key, ':', 2))::uuid;
      EXCEPTION WHEN OTHERS THEN pid := NULL; END;
      IF pid IS NOT NULL THEN mc := public.report_intel_monte_carlo(pid); END IF;
    END IF;
  END IF;
  sources := jsonb_build_object(
    'metric_dictionary', CASE WHEN to_regclass('public.pmo_metric_values') IS NULL THEN 'absent' ELSE 'present' END,
    'evm', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_evm_status' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END,
    'monte_carlo', CASE WHEN to_regclass('public.pmo_monte_carlo_runs') IS NULL THEN 'absent' ELSE 'present' END,
    'portfolio', CASE WHEN to_regclass('public.pmo_portfolios') IS NULL THEN 'absent' ELSE 'present' END,
    'schedule', sched_src, 'health', canon ->> 'source',
    'risks', risks_src, 'benefits', benefits_src);
  RETURN jsonb_build_object(
    'scope_key', p_scope_key, 'scope_kind', kind, 'ref_date', ref, 'computed_at', now(), 'computed_by', p_actor,
    'health_score', health, 'health_band', band, 'health_source', canon ->> 'source',
    'subscores', jsonb_build_object(
      'schedule', jsonb_build_object('value', sched, 'source', sched_src),
      'finance', jsonb_build_object('value', fin, 'source', CASE WHEN fin IS NULL THEN 'none' ELSE 'pmo_evm' END),
      'scope', jsonb_build_object('value', scope_s, 'source', CASE WHEN scope_s IS NULL THEN 'none' ELSE 'main_sites' END),
      'resources', jsonb_build_object('value', res, 'source', CASE WHEN res IS NULL THEN 'none' ELSE 'pmo_metric' END),
      'risks', jsonb_build_object('value', risks_v, 'source', risks_src),
      'benefits', jsonb_build_object('value', benefits_v, 'source', benefits_src)),
    'evm', evm, 'monte_carlo', mc, 'portfolio', pf, 'sources', sources);
END $$;

-- 6. Public doors --------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.report_gov_snapshot_json(r public.report_governance_snapshots) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('scope_key', r.scope_key, 'scope_kind', r.scope_kind, 'ref_date', r.ref_date,
    'computed_at', r.computed_at, 'computed_by', r.computed_by, 'risk', r.risk, 'benefits', r.benefits,
    'gates', r.gates, 'resources', r.resources, 'sources', r.sources)
$$;

CREATE OR REPLACE FUNCTION public.report_governance_compute(p_scope_key text, p_ref_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); ref date; cfg jsonb; kind text; have_ben_reg boolean := false;
  rb jsonb; bb jsonb; gb jsonb; xb jsonb; src jsonb; r public.report_governance_snapshots;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>'', ''project:<uuid>'', ''site:<uuid>''.'))));
  END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'reports.intelligence_governance');
  IF cfg IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT public.report_intel_can_view(p_scope_key, actor) THEN PERFORM public.wf_err('not_found'); END IF;
  ref := coalesce(p_ref_date, CURRENT_DATE);
  kind := CASE WHEN p_scope_key = 'all' THEN 'all' ELSE split_part(p_scope_key, ':', 1) END;
  rb := public.report_gov_risk_block(p_scope_key, ref, cfg, actor);
  bb := public.report_gov_benefits_block(p_scope_key, ref, cfg, actor);
  gb := public.report_gov_gates_block(p_scope_key, ref, cfg, actor);
  xb := public.report_gov_resources_block(p_scope_key, ref, cfg, actor);
  BEGIN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = ''benefits_realization'')' INTO have_ben_reg;
  EXCEPTION WHEN OTHERS THEN have_ben_reg := false; END;
  src := jsonb_build_object(
    'risk', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_risk_aggregation' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END,
    'benefits', CASE WHEN to_regclass('public.register_definitions') IS NOT NULL AND have_ben_reg THEN 'present' ELSE 'absent' END,
    'gates', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_stage_gate_state' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END,
    'resources', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_alloc_loads' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END,
    'capacity', CASE WHEN EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_capacity_heatmaps_json' AND pg_function_is_visible(oid)) THEN 'present' ELSE 'absent' END);
  INSERT INTO public.report_governance_snapshots
    (scope_key, scope_kind, ref_date, risk, benefits, gates, resources, sources, computed_by)
  VALUES (p_scope_key, kind, ref, rb, bb, gb, xb, src, actor)
  ON CONFLICT (scope_key, ref_date) DO UPDATE SET
    risk = EXCLUDED.risk, benefits = EXCLUDED.benefits, gates = EXCLUDED.gates,
    resources = EXCLUDED.resources, sources = EXCLUDED.sources,
    computed_by = EXCLUDED.computed_by, computed_at = now();
  SELECT * INTO r FROM public.report_governance_snapshots WHERE scope_key = p_scope_key AND ref_date = ref;
  -- Input contributor: the risks/benefits subscores are recorded bottom-up
  -- in the one dictionary (#3913) with coverage and ref_date; unavailable
  -- is recorded with a reason, never zero. Guarded so absence of #3913
  -- never breaks the snapshot; site scope has no dictionary scope.
  IF (p_scope_key = 'all' OR p_scope_key ~ '^(portfolio|project):[0-9a-fA-F-]{36}$')
     AND EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'pmo_metric_value_record' AND pg_function_is_visible(oid)) THEN
    DECLARE sub record;
    BEGIN
      FOR sub IN SELECT e.key AS name, (e.value ->> 'value')::numeric AS val
                   FROM jsonb_each(jsonb_build_object(
                     'risks', coalesce(rb -> 'subscore', '{}'::jsonb),
                     'benefits', coalesce(bb -> 'subscore', '{}'::jsonb))) e
      LOOP
        BEGIN
          EXECUTE 'SELECT public.pmo_metric_value_record($1, $2, $3, $4, $5, $6, $7, $8, $9)'
            USING p_scope_key, 'health_' || sub.name, ref, sub.val,
              CASE WHEN sub.val IS NULL THEN 0 ELSE 1 END::numeric, 1::numeric,
              'report_governance_compute',
              CASE WHEN sub.val IS NULL THEN 'unavailable' ELSE 'available' END,
              CASE WHEN sub.val IS NULL THEN 'Subscore input is not present for this scope and date.' ELSE NULL END;
        EXCEPTION WHEN OTHERS THEN RAISE WARNING 'report_governance_subscore failed: %', SQLERRM;
        END;
      END LOOP;
    END;
  END IF;
  PERFORM public.log_audit_write('report_governance_compute', 'report_governance_snapshot', p_scope_key, NULL,
    public.report_gov_snapshot_json(r), 'governance compute');
  RETURN public.report_gov_snapshot_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.report_governance_get(p_scope_key text, p_ref_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); r public.report_governance_snapshots;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_scope_key IS NULL OR (p_scope_key <> 'all' AND p_scope_key !~ '^(portfolio|project|site):[0-9a-fA-F-]{36}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/scope_key', 'invalid', '''all'' or ''portfolio:<uuid>'', ''project:<uuid>'', ''site:<uuid>''.'))));
  END IF;
  IF NOT public.report_intel_can_view(p_scope_key, actor) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM public.report_governance_snapshots
   WHERE scope_key = p_scope_key AND (p_ref_date IS NULL OR ref_date <= p_ref_date)
   ORDER BY ref_date DESC LIMIT 1;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No stored snapshot for this scope. Compute it first.'));
  END IF;
  RETURN public.report_gov_snapshot_json(r);
END $$;

CREATE OR REPLACE FUNCTION public.report_governance_purge() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cfg jsonb; n int;
BEGIN
  IF actor IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF NOT public.app_user_is_system_admin(actor) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  cfg := (SELECT value FROM public.settings WHERE key = 'reports.intelligence_governance');
  DELETE FROM public.report_governance_snapshots
   WHERE ref_date < CURRENT_DATE - coalesce((cfg ->> 'snapshot_retention_days')::int, 365);
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('report_governance_purge', 'report_governance_snapshot', 'all', NULL,
    jsonb_build_object('purged', n), 'governance snapshot purge');
  RETURN jsonb_build_object('purged', n);
END $$;

-- 7. The data-reset plan keeps the new table (m-2; R1-1 pattern, patched in place)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('report_governance_snapshots' IN def) = 0 THEN
    IF position('''contractor_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no contractor_rules anchor'; END IF;
    def := replace(def, '''contractor_rules''', '''contractor_rules'', ''report_governance_snapshots''');
    EXECUTE def;
  END IF;
END $$;

-- 8. Audit entities map to the reports module (1085 pattern) ------------------
UPDATE public.settings s
   SET value = n.add || s.value, updated_at = now()
  FROM (SELECT jsonb_strip_nulls(jsonb_build_object('report_governance_snapshot', 'reports')) AS add) n
 WHERE s.key = 'logs.audit.entity_modules' AND jsonb_typeof(s.value) = 'object';

-- 9. Grants (1097 pattern) ------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.report_governance_snapshots TO sham_definer;
  GRANT SELECT, UPDATE ON public.report_governance_snapshots TO pmis_reset_owner;
  FOREACH f IN ARRAY ARRAY['reports_intelligence_governance_json()', 'admin_set_reports_intelligence_governance(jsonb,text,integer)',
    'report_gov_regions(uuid)', 'report_gov_portfolio_of(text)',
    'report_gov_risk_block(text,date,jsonb,uuid)', 'report_gov_benefits_block(text,date,jsonb,uuid)',
    'report_gov_gates_block(text,date,jsonb,uuid)', 'report_gov_resources_block(text,date,jsonb,uuid)',
    'report_governance_health_subscores(text,date)', 'report_intel_canonical_health(text,date)',
    'report_intel_snapshot_json(report_intelligence_snapshots)',
    'report_intel_compute_row(text,date,jsonb,uuid)',
    'report_gov_snapshot_json(report_governance_snapshots)',
    'report_governance_compute(text,date)', 'report_governance_get(text,date)',
    'report_governance_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION reports_intelligence_governance_json(), admin_set_reports_intelligence_governance(jsonb,text,integer),
      report_governance_compute(text,date), report_governance_get(text,date),
      report_governance_purge() TO sham_app;
  END IF;
END $$;
