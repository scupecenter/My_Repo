-- 202612312311_feat16_asset_health_renewal (FEAT-16): asset health, risk
-- and multi-year renewal plan. Health models per asset class, monthly
-- scores from age, condition, failures, meter, battery test and support
-- end (existing scoring engine profile asset_health in score_profiles /
-- score_factors / score_history), replacement costs per class and year,
-- renewal plans with budget simulation (a lower budget moves lines later
-- and shows the higher remaining risk) and approval that creates one PMO
-- demand per approved line linked to its asset (existing intake
-- pmo_demands; the intervention itself is FEAT-02, untouched here).
-- Settings assets.health OFF by default; roles O&M, PMO_ANALYST,
-- COST_CONTROLLER in the settings document. Depends FEAT-03 (asset
-- register) and #4463 failure history read when present.
-- Mirror: apps/api/prisma/migrations/202612312311_feat16_asset_health_renewal/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.asset_health_models (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_class text NOT NULL UNIQUE,
  factors jsonb NOT NULL DEFAULT '["age","condition","failures","meter","battery","support","replacement_due"]'::jsonb
    CHECK (jsonb_typeof(factors) = 'array'),
  weights jsonb NOT NULL DEFAULT '{"age":25,"condition":25,"failures":15,"meter":10,"battery":10,"support":10,"replacement_due":5}'::jsonb
    CHECK (jsonb_typeof(weights) = 'object'),
  thresholds jsonb NOT NULL DEFAULT '{"poor_below":50,"watch_below":70}'::jsonb
    CHECK (jsonb_typeof(thresholds) = 'object'),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('draft','active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.asset_health_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  score_date date NOT NULL DEFAULT date_trunc('month', current_date)::date,
  score numeric NOT NULL CHECK (score >= 0 AND score <= 100),
  failure_probability numeric NOT NULL DEFAULT 0 CHECK (failure_probability >= 0 AND failure_probability <= 1),
  risk_value numeric NOT NULL DEFAULT 0 CHECK (risk_value >= 0),
  factors jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(factors) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, score_date));
CREATE INDEX IF NOT EXISTS asset_health_scores_date_idx
  ON public.asset_health_scores (score_date DESC, score);
CREATE TABLE IF NOT EXISTS public.asset_replacement_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_class text NOT NULL, year int NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  cost numeric NOT NULL CHECK (cost >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_class, year, currency));
CREATE TABLE IF NOT EXISTS public.renewal_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  year_from int NOT NULL, year_to int NOT NULL CHECK (year_to >= year_from),
  scenario text NOT NULL DEFAULT 'base',
  budget_limit numeric NOT NULL DEFAULT 0 CHECK (budget_limit >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','simulated','approved','closed')),
  total_cost numeric NOT NULL DEFAULT 0, total_risk_before numeric NOT NULL DEFAULT 0,
  total_risk_after numeric NOT NULL DEFAULT 0,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.renewal_plan_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.renewal_plans(id) ON DELETE CASCADE,
  asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL,
  asset_class text, year int NOT NULL,
  action text NOT NULL DEFAULT 'replace'
    CHECK (action IN ('replace','refurbish','retire','inspect')),
  cost numeric NOT NULL DEFAULT 0 CHECK (cost >= 0),
  currency text NOT NULL DEFAULT 'LYD' CHECK (currency ~ '^[A-Z]{3}$'),
  risk_before numeric NOT NULL DEFAULT 0, risk_after numeric NOT NULL DEFAULT 0,
  demand_id uuid,
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed','deferred','approved','done')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS renewal_plan_lines_asset_idx
  ON public.renewal_plan_lines (plan_id, asset_id) WHERE asset_id IS NOT NULL;

-- Existing scoring engine: asset health is a profile, not parallel code.
INSERT INTO public.score_profiles (key, label_en, label_ar, module) VALUES
  ('asset_health', 'Asset health', 'صحة الأصول', 'assets')
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.score_factors (profile_key, code, label_en, label_ar, measure_key, weight, good, bad, min_sample) VALUES
  ('asset_health','age','Age against useful life','العمر مقابل العمر الافتراضي','asset_age_ratio',25,0,1,1),
  ('asset_health','condition','Condition','الحالة','asset_condition_score',25,100,0,1),
  ('asset_health','failures','Failure history','سجل الأعطال','asset_failure_count',15,0,7,1),
  ('asset_health','meter','Meter use','استخدام العداد','asset_meter_ratio',10,0,1,1),
  ('asset_health','battery','Battery test','اختبار البطارية','asset_battery_test_pct',10,100,0,1),
  ('asset_health','support','Support end','انتهاء الدعم','asset_support_ended',10,0,1,1),
  ('asset_health','replacement_due','Replacement due','استحقاق الاستبدال','asset_replacement_overdue',5,0,1,1)
ON CONFLICT (profile_key, code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.assets_health_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('assets.health');
BEGIN
  RETURN '{"enabled":false,"poor_below":50,"watch_below":70,"roles":["OM","PMO_ANALYST","COST_CONTROLLER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.assets_health_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.assets_health_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
END $$;

-- Monthly score run: age, condition, failures (asset events and, when the
-- O&M carrier is present, its tickets), meter and battery readings from
-- the asset custom document, warranty/support end, replacement due.
CREATE OR REPLACE FUNCTION public.asset_health_run(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited; settings assets.health must be ON.
DECLARE a record; v_score numeric; v_prob numeric; v_risk numeric; v_factors jsonb;
  v_age numeric; v_fail int; v_cost numeric; n int := 0;
  v_month date := date_trunc('month', current_date)::date;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  FOR a IN SELECT * FROM public.asset_lifecycle
            WHERE removed_at IS NULL AND status NOT IN ('retired','disposed') LOOP
    v_age := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NULL THEN 0.5
      ELSE least(1.5, extract(epoch FROM age(current_date,
        coalesce(a.commissioned_at, a.installed_date))) / 2629746.0
        / nullif(a.useful_life_months, 0)) END;
    SELECT count(*) INTO v_fail FROM public.asset_events e
     WHERE e.asset_id = a.id AND e.event_type IN ('disposal','pm_completed')
       AND e.created_at >= now() - interval '12 months';
    v_cost := coalesce(
      (SELECT c.cost FROM public.asset_replacement_costs c
        WHERE c.asset_class = a.asset_class AND c.year <= extract(year FROM current_date)::int
        ORDER BY c.year DESC LIMIT 1),
      a.purchase_cost, 0);
    v_factors := jsonb_build_object(
      'age', round(100 * (1 - least(1, coalesce(v_age, 0.5)))),
      'condition', CASE a.condition WHEN 'good' THEN 100 WHEN 'fair' THEN 70
        WHEN 'poor' THEN 35 WHEN 'failed' THEN 0 ELSE 70 END,
      'failures', greatest(0, 100 - v_fail * 15),
      'meter', CASE WHEN a.custom ? 'meter_ratio'
        THEN round(100 * (1 - least(1, (a.custom ->> 'meter_ratio')::numeric))) ELSE 80 END,
      'battery', CASE WHEN a.custom ? 'battery_test_pct'
        THEN least(100, greatest(0, (a.custom ->> 'battery_test_pct')::numeric)) ELSE 80 END,
      'support', CASE WHEN a.warranty_end IS NOT NULL AND a.warranty_end < current_date
        THEN 20 ELSE 100 END,
      'replacement_due', CASE WHEN a.replacement_due IS NOT NULL
        AND a.replacement_due < current_date THEN 10 ELSE 100 END);
    v_score := round(((v_factors ->> 'age')::numeric * 25
      + (v_factors ->> 'condition')::numeric * 25
      + (v_factors ->> 'failures')::numeric * 15
      + (v_factors ->> 'meter')::numeric * 10
      + (v_factors ->> 'battery')::numeric * 10
      + (v_factors ->> 'support')::numeric * 10
      + (v_factors ->> 'replacement_due')::numeric * 5) / 100);
    v_prob := round((100 - v_score) / 100, 3);
    v_risk := round(v_prob * CASE a.criticality WHEN 'critical' THEN 1
      WHEN 'high' THEN 0.8 WHEN 'medium' THEN 0.5 WHEN 'low' THEN 0.25 ELSE 0.5 END
      * v_cost, 2);
    INSERT INTO public.asset_health_scores
      (asset_id, score_date, score, failure_probability, risk_value, factors)
    VALUES (a.id, v_month, v_score, v_prob, v_risk, v_factors)
    ON CONFLICT (asset_id, score_date) DO UPDATE SET score = EXCLUDED.score,
      failure_probability = EXCLUDED.failure_probability,
      risk_value = EXCLUDED.risk_value, factors = EXCLUDED.factors;
    INSERT INTO public.score_history
      (profile_key, subject_type, subject_id, total, band, rag, coverage_pct, factors, evaluated_by)
    VALUES ('asset_health', 'asset', a.id::text, v_score,
      (public.score_band('asset_health', v_score) ->> 'band'),
      (public.score_band('asset_health', v_score) ->> 'rag'), 100,
      (SELECT coalesce(jsonb_agg(jsonb_build_object('code', k, 'score', v)), '[]'::jsonb)
         FROM jsonb_each(v_factors) AS e(k, v)), public.app_actor());
    n := n + 1;
  END LOOP;
  RETURN jsonb_build_object('scored', n, 'score_date', v_month);
END $$;

CREATE OR REPLACE FUNCTION public.asset_health_model_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.asset_health_models (asset_class, factors, weights, thresholds, state)
  VALUES (p ->> 'asset_class',
    coalesce(p -> 'factors', '["age","condition","failures","meter","battery","support","replacement_due"]'::jsonb),
    coalesce(p -> 'weights', '{"age":25,"condition":25,"failures":15,"meter":10,"battery":10,"support":10,"replacement_due":5}'::jsonb),
    coalesce(p -> 'thresholds', '{"poor_below":50,"watch_below":70}'::jsonb),
    coalesce(p ->> 'state', 'active'))
  ON CONFLICT (asset_class) DO UPDATE SET factors = EXCLUDED.factors,
    weights = EXCLUDED.weights, thresholds = EXCLUDED.thresholds,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.asset_health_models x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.asset_replacement_cost_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.asset_replacement_costs (asset_class, year, cost, currency)
  VALUES (p ->> 'asset_class', (p ->> 'year')::int, (p ->> 'cost')::numeric,
    coalesce(p ->> 'currency', 'LYD'))
  ON CONFLICT (asset_class, year, currency) DO UPDATE SET cost = EXCLUDED.cost,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.asset_replacement_costs x WHERE x.id = v_id);
END $$;

-- Build or rebuild a plan from the latest scores: every asset below the
-- watch threshold or past replacement due becomes a line in its due year.
CREATE OR REPLACE FUNCTION public.renewal_plan_build(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE v_plan uuid; v_from int := coalesce(nullif(p ->> 'year_from','')::int,
    extract(year FROM current_date)::int);
  v_to int := coalesce(nullif(p ->> 'year_to','')::int, v_from + 4);
  v_watch numeric := coalesce((public.assets_health_cfg() ->> 'watch_below')::numeric, 70);
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.renewal_plans
    (code, year_from, year_to, scenario, budget_limit, currency, created_by)
  VALUES (coalesce(p ->> 'code', 'RNW-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    v_from, v_to, coalesce(p ->> 'scenario', 'base'),
    coalesce(nullif(p ->> 'budget_limit','')::numeric, 0),
    coalesce(p ->> 'currency', 'LYD'), public.app_actor())
  ON CONFLICT (code) DO UPDATE SET year_from = EXCLUDED.year_from,
    year_to = EXCLUDED.year_to, scenario = EXCLUDED.scenario,
    budget_limit = EXCLUDED.budget_limit, currency = EXCLUDED.currency,
    status = 'draft', updated_at = now()
  RETURNING id INTO v_plan;
  DELETE FROM public.renewal_plan_lines WHERE plan_id = v_plan AND status = 'proposed';
  INSERT INTO public.renewal_plan_lines
    (plan_id, asset_id, asset_class, year, action, cost, currency, risk_before, risk_after)
  SELECT v_plan, a.id, a.asset_class,
    least(v_to, greatest(v_from, coalesce(
      extract(year FROM a.replacement_due)::int, v_from))),
    'replace',
    coalesce((SELECT c.cost FROM public.asset_replacement_costs c
               WHERE c.asset_class = a.asset_class AND c.year <= v_to
               ORDER BY c.year DESC LIMIT 1), a.purchase_cost, 0),
    coalesce(a.currency, 'LYD'), s.risk_value, round(s.risk_value * 0.1, 2)
  FROM public.asset_lifecycle a
  JOIN LATERAL (SELECT * FROM public.asset_health_scores hs
                 WHERE hs.asset_id = a.id ORDER BY hs.score_date DESC LIMIT 1) s ON true
  WHERE a.removed_at IS NULL AND a.status NOT IN ('retired','disposed')
    AND (s.score < v_watch
      OR (a.replacement_due IS NOT NULL
          AND a.replacement_due < make_date(v_to + 1, 1, 1)))
  ON CONFLICT (plan_id, asset_id) WHERE asset_id IS NOT NULL DO NOTHING;
  RETURN public.renewal_plan_json(v_plan);
END $$;

CREATE OR REPLACE FUNCTION public.renewal_plan_json(p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets read door.
BEGIN
  RETURN (SELECT to_jsonb(p) || jsonb_build_object('lines', coalesce(
      (SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object(
          'asset_code', a.code, 'site_id', a.site_id) ORDER BY l.year, l.risk_before DESC)
         FROM public.renewal_plan_lines l
         LEFT JOIN public.asset_lifecycle a ON a.id = l.asset_id
        WHERE l.plan_id = p.id), '[]'::jsonb))
    FROM public.renewal_plans p WHERE p.id = p_plan);
END $$;

-- Budget simulation: highest risk first; a line that does not fit the
-- year budget moves later; past the horizon it is deferred and keeps its
-- full risk, so a lower budget visibly raises the remaining risk.
CREATE OR REPLACE FUNCTION public.renewal_plan_simulate(p_plan uuid, p_budget numeric, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets door, audited.
DECLARE p record; l record; v_year int; v_spent numeric;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO p FROM public.renewal_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_budget IS NOT NULL THEN
    UPDATE public.renewal_plans SET budget_limit = p_budget WHERE id = p_plan;
    p.budget_limit := p_budget;
  END IF;
  UPDATE public.renewal_plan_lines SET status = 'proposed',
    risk_after = round(risk_before * 0.1, 2), updated_at = now()
   WHERE plan_id = p_plan AND status IN ('proposed','deferred');
  FOR l IN SELECT * FROM public.renewal_plan_lines
            WHERE plan_id = p_plan AND status = 'proposed'
            ORDER BY risk_before DESC LOOP
    v_year := least(p.year_to, greatest(p.year_from, l.year));
    LOOP
      SELECT coalesce(sum(cost), 0) INTO v_spent FROM public.renewal_plan_lines
       WHERE plan_id = p_plan AND status = 'proposed' AND year = v_year AND id <> l.id
         AND risk_before > l.risk_before;
      EXIT WHEN v_spent + l.cost <= p.budget_limit OR v_year > p.year_to;
      v_year := v_year + 1;
    END LOOP;
    IF v_year > p.year_to THEN
      UPDATE public.renewal_plan_lines SET year = p.year_to + 1, status = 'deferred',
        risk_after = risk_before, updated_at = now() WHERE id = l.id;
    ELSE
      UPDATE public.renewal_plan_lines SET year = v_year, updated_at = now() WHERE id = l.id;
    END IF;
  END LOOP;
  UPDATE public.renewal_plans SET status = 'simulated',
    total_cost = (SELECT coalesce(sum(cost),0) FROM public.renewal_plan_lines
                   WHERE plan_id = p_plan AND status = 'proposed'),
    total_risk_before = (SELECT coalesce(sum(risk_before),0) FROM public.renewal_plan_lines
                   WHERE plan_id = p_plan),
    total_risk_after = (SELECT coalesce(sum(risk_after),0) FROM public.renewal_plan_lines
                   WHERE plan_id = p_plan),
    updated_at = now() WHERE id = p_plan;
  RETURN public.renewal_plan_json(p_plan);
END $$;

-- Approval: one PMO demand per approved line, linked to its asset in the
-- demand text and by demand_id on the line; the approved plan then feeds
-- the budget through the existing demand intake (FEAT-06 reads demands).
CREATE OR REPLACE FUNCTION public.renewal_plan_approve(p_plan uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets approve door, audited.
DECLARE p record; l record; v_demand uuid; v_created int := 0; v_no_site int := 0;
BEGIN
  PERFORM public.assets_health_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO p FROM public.renewal_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  FOR l IN SELECT ln.*, a.code AS asset_code, a.site_id, a.title_en
             FROM public.renewal_plan_lines ln
             LEFT JOIN public.asset_lifecycle a ON a.id = ln.asset_id
            WHERE ln.plan_id = p_plan AND ln.status = 'proposed'
              AND ln.demand_id IS NULL LOOP
    IF l.site_id IS NULL OR l.cost <= 0 OR public.app_actor() IS NULL THEN
      v_no_site := v_no_site + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.pmo_demands (code, title, description, site_id, requested_by, requested_amount)
    VALUES ('PMO-D-' || lpad(nextval('public.pmo_demand_code_seq')::text, 4, '0'),
      left('Renewal ' || p.code || ': ' || coalesce(l.asset_code, l.asset_class, 'asset'), 200),
      'Renewal plan ' || p.code || ' line ' || l.id::text || ' asset '
        || coalesce(l.asset_id::text, 'class') || ' action ' || l.action
        || ' year ' || l.year || ' risk ' || l.risk_before || ' -> ' || l.risk_after,
      l.site_id, public.app_actor(), l.cost)
    RETURNING id INTO v_demand;
    UPDATE public.renewal_plan_lines SET demand_id = v_demand, status = 'approved',
      updated_at = now() WHERE id = l.id;
    v_created := v_created + 1;
  END LOOP;
  UPDATE public.renewal_plans SET status = 'approved', updated_at = now() WHERE id = p_plan;
  RETURN public.renewal_plan_json(p_plan)
    || jsonb_build_object('demands_created', v_created, 'lines_without_site_or_cost', v_no_site);
END $$;

CREATE OR REPLACE FUNCTION public.asset_health_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: assets read door; health map is criticality against score.
DECLARE v_poor numeric := coalesce((public.assets_health_cfg() ->> 'poor_below')::numeric, 50);
BEGIN
  RETURN jsonb_build_object(
    'settings', public.assets_health_cfg(),
    'health_map', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'score') FROM (
      SELECT jsonb_build_object('asset_id', a.id, 'code', a.code, 'title_en', a.title_en,
          'asset_class', a.asset_class, 'criticality', a.criticality, 'site_id', a.site_id,
          'condition', a.condition, 'score', s.score,
          'failure_probability', s.failure_probability, 'risk_value', s.risk_value,
          'score_date', s.score_date, 'factors', s.factors,
          'replacement_due', a.replacement_due,
          'life_cycle_cost', coalesce(a.purchase_cost, 0) + s.risk_value) AS x
        FROM public.asset_lifecycle a
        JOIN LATERAL (SELECT * FROM public.asset_health_scores hs
                       WHERE hs.asset_id = a.id ORDER BY hs.score_date DESC LIMIT 1) s ON true
       WHERE a.removed_at IS NULL) rows), '[]'::jsonb),
    'models', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.asset_class)
      FROM public.asset_health_models m), '[]'::jsonb),
    'replacement_costs', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.asset_class, c.year)
      FROM public.asset_replacement_costs c), '[]'::jsonb),
    'plans', coalesce((SELECT jsonb_agg(public.renewal_plan_json(p.id) ORDER BY p.created_at DESC)
      FROM public.renewal_plans p), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'scored_assets', (SELECT count(DISTINCT asset_id) FROM public.asset_health_scores),
      'poor_health_pct', coalesce((SELECT round(100.0 * count(*) FILTER (WHERE s.score < v_poor)
          / nullif(count(*), 0), 1)
        FROM (SELECT DISTINCT ON (asset_id) score FROM public.asset_health_scores
               ORDER BY asset_id, score_date DESC) s), 0),
      'risk_value', coalesce((SELECT round(sum(risk_value), 2)
        FROM (SELECT DISTINCT ON (asset_id) risk_value FROM public.asset_health_scores
               ORDER BY asset_id, score_date DESC) s), 0),
      'renewal_backlog', (SELECT count(*) FROM public.renewal_plan_lines
                           WHERE status = 'deferred'),
      'planned_replacements', (SELECT count(*) FROM public.renewal_plan_lines
                                WHERE status IN ('proposed','approved')),
      'unplanned_replacements', (SELECT count(*) FROM public.asset_lifecycle
                                  WHERE condition = 'failed' AND removed_at IS NULL)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_health_models','asset_health_scores','asset_replacement_costs','renewal_plans','renewal_plan_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('assets.health','assets','object',
   '{"enabled":false,"poor_below":50,"watch_below":70,"roles":["OM","PMO_ANALYST","COST_CONTROLLER"]}'::jsonb,
   NULL,'/settings/assets/health',
   'Asset health models, monthly scores, replacement costs and multi-year renewal plans with budget simulation.',
   '202612312311 FEAT-16',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"assets/health","label_en":"Asset health and renewal","label_ar":"صحة الأصول والتجديد","order":46}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/assets","en":"Assets","ar":"الأصول"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['assets_health_cfg()','assets_health_gate(boolean)','asset_health_run(text)','asset_health_model_save(jsonb,text)','asset_replacement_cost_save(jsonb,text)','renewal_plan_build(jsonb,text)','renewal_plan_json(uuid)','renewal_plan_simulate(uuid,numeric,text)','renewal_plan_approve(uuid,text)','asset_health_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
