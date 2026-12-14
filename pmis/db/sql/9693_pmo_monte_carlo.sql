-- 9693_pmo_monte_carlo: portfolio-level Monte Carlo (PMO bundle J-4, H-04, 2026-12-11; decision N-project rule).
-- Mirror: db/sql/9693_pmo_monte_carlo.sql (kept byte-identical to prisma/migrations/9693_pmo_monte_carlo/migration.sql).
--
-- WHAT THIS ADDS. On main, Monte Carlo exists only per site (#3393: the schedule_risk settings group,
-- migration 8601, and the simulation in the API) — there is no portfolio exposure. This migration adds it:
--   1. pmo_monte_carlo_runs: a correlated portfolio run (portfolio, iterations, confidence percentile,
--      seed, the correlation groups as JSONB, feed_basis manual or site_feed_3393). The seed makes the
--      run reproducible: the same seed and inputs always store the same distribution.
--   2. pmo_monte_carlo_inputs: one input row per project (optimistic, likely and pessimistic days; low,
--      likely and high cost; the correlation group the project shares its draw with; the source of the
--      row — manual, or schedule_risk_feed when the per-site outputs of #3393 feed it). A run holds any
--      number of inputs (N-project rule: no fixed limit anywhere).
--   3. pmo_monte_carlo_results: the stored distribution (P50/P80/P95 finish days and cost, the P80
--      finish date, the basis). The simulation itself runs in the API service (seeded, deterministic for
--      a seed; one shared draw per correlation group per iteration) and stores here; the database never
--      invents a distribution. A stored P50 is never above its P80, and a P80 never above its P95.
--   4. H-08 consumer side (actuals): each input row carries actuals_jsonb — the hours and cost actuals
--      of the J-3 actuals feed (3e). When actuals carry a progress fraction, the simulation shrinks the
--      remaining likely days by it; the writer of the actuals feed is J-3, not this migration, so nothing
--      of 3e is duplicated here.
--   5. pmo_monte_carlo_run_create() / pmo_monte_carlo_store() / pmo_monte_carlo_run_json() /
--      pmo_monte_carlo_runs_json(): the guarded writers (admin.settings edit, a reason) and the readers
--      (portfolio membership, decision Q-1). Creating a run needs monte_carlo.enabled on (default OFF).
-- DEPENDENCIES. J-1 (projects, portfolios); #3393 (per-site outputs feed the inputs); J-3 (actuals feed).
-- No behaviour change to old migrations.
-- RESET. All three new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_monte_carlo_runs (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id   uuid NOT NULL,
  scenario_id    uuid, -- identity in #3914 pmo_scenarios; ref kind monte_carlo
  status         text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete')),
  iterations     integer NOT NULL CHECK (iterations BETWEEN 100 AND 20000),
  confidence_pct integer NOT NULL CHECK (confidence_pct BETWEEN 50 AND 99),
  seed           bigint NOT NULL,
  correlation    jsonb NOT NULL DEFAULT '{}'::jsonb,
  feed_basis     text NOT NULL DEFAULT 'manual' CHECK (feed_basis IN ('manual', 'site_feed_3393')),
  created_by     uuid REFERENCES public.users (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_monte_carlo_runs_portfolio ON public.pmo_monte_carlo_runs (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_monte_carlo_inputs (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id            uuid NOT NULL REFERENCES public.pmo_monte_carlo_runs (id) ON DELETE CASCADE,
  project_id        uuid NOT NULL,
  optimistic_days   numeric NOT NULL CHECK (optimistic_days >= 0),
  likely_days       numeric NOT NULL CHECK (likely_days >= 0),
  pessimistic_days  numeric NOT NULL CHECK (pessimistic_days >= 0),
  cost_low          numeric NOT NULL CHECK (cost_low >= 0),
  cost_likely       numeric NOT NULL CHECK (cost_likely >= 0),
  cost_high         numeric NOT NULL CHECK (cost_high >= 0),
  correlation_group text NOT NULL DEFAULT 'default' CHECK (char_length(btrim(correlation_group)) BETWEEN 1 AND 100),
  actuals_jsonb     jsonb NOT NULL DEFAULT '{}'::jsonb,
  source            text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'schedule_risk_feed')),
  CHECK (optimistic_days <= likely_days AND likely_days <= pessimistic_days),
  CHECK (cost_low <= cost_likely AND cost_likely <= cost_high)
);
CREATE INDEX IF NOT EXISTS pmo_monte_carlo_inputs_run ON public.pmo_monte_carlo_inputs (run_id);
CREATE INDEX IF NOT EXISTS pmo_monte_carlo_inputs_project ON public.pmo_monte_carlo_inputs (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_monte_carlo_results (
  run_id           uuid PRIMARY KEY REFERENCES public.pmo_monte_carlo_runs (id) ON DELETE CASCADE,
  p50_finish_days  numeric NOT NULL CHECK (p50_finish_days >= 0),
  p80_finish_days  numeric NOT NULL CHECK (p80_finish_days >= 0),
  p95_finish_days  numeric NOT NULL CHECK (p95_finish_days >= 0),
  p50_cost         numeric NOT NULL CHECK (p50_cost >= 0),
  p80_cost         numeric NOT NULL CHECK (p80_cost >= 0),
  p95_cost         numeric NOT NULL CHECK (p95_cost >= 0),
  finish_date_p80  date,
  basis            text NOT NULL DEFAULT 'seeded_simulation',
  stored_by        uuid REFERENCES public.users (id),
  stored_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (p50_finish_days <= p80_finish_days AND p80_finish_days <= p95_finish_days),
  CHECK (p50_cost <= p80_cost AND p80_cost <= p95_cost)
);

CREATE OR REPLACE FUNCTION public.pmo_monte_carlo_run_json(p_run uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', run.id, 'portfolio_id', run.portfolio_id, 'scenario_id', run.scenario_id, 'status', run.status, 'iterations', run.iterations,
      'confidence_pct', run.confidence_pct, 'seed', run.seed, 'correlation', run.correlation,
      'feed_basis', run.feed_basis, 'created_at', run.created_at,
      'inputs', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'project_id', i.project_id, 'optimistic_days', i.optimistic_days, 'likely_days', i.likely_days,
          'pessimistic_days', i.pessimistic_days, 'cost_low', i.cost_low, 'cost_likely', i.cost_likely,
          'cost_high', i.cost_high, 'correlation_group', i.correlation_group, 'actuals_jsonb', i.actuals_jsonb,
          'source', i.source) ORDER BY i.project_id), '[]'::jsonb)
        FROM public.pmo_monte_carlo_inputs i WHERE i.run_id = run.id),
      'results', (SELECT jsonb_build_object(
          'p50_finish_days', res.p50_finish_days, 'p80_finish_days', res.p80_finish_days, 'p95_finish_days', res.p95_finish_days,
          'p50_cost', res.p50_cost, 'p80_cost', res.p80_cost, 'p95_cost', res.p95_cost,
          'finish_date_p80', res.finish_date_p80, 'basis', res.basis, 'stored_at', res.stored_at)
        FROM public.pmo_monte_carlo_results res WHERE res.run_id = run.id))
    INTO r FROM public.pmo_monte_carlo_runs run WHERE run.id = p_run;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_monte_carlo_runs_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', run.id, 'portfolio_id', run.portfolio_id, 'scenario_id', run.scenario_id, 'status', run.status, 'iterations', run.iterations,
      'confidence_pct', run.confidence_pct, 'seed', run.seed, 'feed_basis', run.feed_basis, 'created_at', run.created_at,
      'input_count', (SELECT count(*)::int FROM public.pmo_monte_carlo_inputs i WHERE i.run_id = run.id),
      'has_results', EXISTS (SELECT 1 FROM public.pmo_monte_carlo_results res WHERE res.run_id = run.id))
    ORDER BY run.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_monte_carlo_runs run
    WHERE public.pmo_features_can_view_portfolio(p_user, run.portfolio_id)
      AND (p_portfolio IS NULL OR run.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('runs', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_monte_carlo_run_create(p_portfolio_id uuid, p_iterations integer, p_confidence_pct integer, p_seed bigint, p_correlation jsonb, p_inputs jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; sid uuid; n int := 0; e jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('monte_carlo.enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/monte_carlo/enabled', 'invalid', 'Portfolio Monte Carlo is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_iterations IS NULL OR p_iterations NOT BETWEEN 100 AND 20000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/iterations', 'invalid', '100 to 20000 iterations.'))));
  END IF;
  IF p_confidence_pct IS NULL OR p_confidence_pct NOT BETWEEN 50 AND 99 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/confidence_pct', 'invalid', '50 to 99 percent.'))));
  END IF;
  IF p_inputs IS NULL OR jsonb_typeof(p_inputs) IS DISTINCT FROM 'array' OR jsonb_array_length(p_inputs) < 1 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/inputs', 'required', 'At least one project input is required.'))));
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_inputs) LOOP
    IF jsonb_typeof(e -> 'project_id') IS DISTINCT FROM 'string'
       OR (e ->> 'optimistic_days')::numeric IS NULL OR (e ->> 'likely_days')::numeric IS NULL OR (e ->> 'pessimistic_days')::numeric IS NULL
       OR (e ->> 'cost_low')::numeric IS NULL OR (e ->> 'cost_likely')::numeric IS NULL OR (e ->> 'cost_high')::numeric IS NULL
       OR (e ->> 'optimistic_days')::numeric < 0 OR (e ->> 'likely_days')::numeric < (e ->> 'optimistic_days')::numeric
       OR (e ->> 'pessimistic_days')::numeric < (e ->> 'likely_days')::numeric
       OR (e ->> 'cost_low')::numeric < 0 OR (e ->> 'cost_likely')::numeric < (e ->> 'cost_low')::numeric
       OR (e ->> 'cost_high')::numeric < (e ->> 'cost_likely')::numeric THEN
      errs := errs || public.reg_err_item('/inputs', 'invalid', 'Each input is {project_id, optimistic_days <= likely_days <= pessimistic_days, cost_low <= cost_likely <= cost_high}, all at zero or above.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.pmo_monte_carlo_runs (portfolio_id, iterations, confidence_pct, seed, correlation,
      feed_basis, created_by)
  VALUES (p_portfolio_id, p_iterations, p_confidence_pct, coalesce(p_seed, 1), coalesce(p_correlation, '{}'::jsonb),
    CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(p_inputs) x WHERE (x.value ->> 'source') = 'schedule_risk_feed') THEN 'site_feed_3393' ELSE 'manual' END,
    public.app_actor()) RETURNING id INTO nid;
  IF to_regclass('public.pmo_scenario_refs') IS NOT NULL AND to_regclass('public.pmo_scenarios') IS NOT NULL THEN
    BEGIN EXECUTE 'INSERT INTO public.pmo_scenarios(code,kind,label,status,created_by) VALUES ($1,''monte_carlo'',$2,''active'',$3) ON CONFLICT (code) DO UPDATE SET label=EXCLUDED.label RETURNING id' INTO sid USING 'mc-'||nid::text, 'Monte Carlo run', public.app_actor();
    UPDATE public.pmo_monte_carlo_runs SET scenario_id=sid WHERE id=nid;
    EXECUTE 'INSERT INTO public.pmo_scenario_refs(scenario_id,source_kind,source_id,created_by) VALUES ($1,''monte_carlo'',$2,$3) ON CONFLICT DO NOTHING' USING sid,nid::text,public.app_actor();
    EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
  INSERT INTO public.pmo_monte_carlo_inputs (run_id, project_id, optimistic_days, likely_days, pessimistic_days,
      cost_low, cost_likely, cost_high, correlation_group, actuals_jsonb, source)
  SELECT nid, (x.value ->> 'project_id')::uuid,
    (x.value ->> 'optimistic_days')::numeric, (x.value ->> 'likely_days')::numeric, (x.value ->> 'pessimistic_days')::numeric,
    (x.value ->> 'cost_low')::numeric, (x.value ->> 'cost_likely')::numeric, (x.value ->> 'cost_high')::numeric,
    coalesce(NULLIF(btrim(x.value ->> 'correlation_group'), ''), 'default'),
    coalesce(x.value -> 'actuals_jsonb', '{}'::jsonb),
    CASE WHEN (x.value ->> 'source') = 'schedule_risk_feed' THEN 'schedule_risk_feed' ELSE 'manual' END
  FROM jsonb_array_elements(p_inputs) x;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.log_audit_write('pmo_monte_carlo_run_create', 'monte_carlo_run', nid::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio_id, 'iterations', p_iterations, 'inputs', n), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'portfolio_id', p_portfolio_id, 'iterations', p_iterations,
    'confidence_pct', p_confidence_pct, 'seed', coalesce(p_seed, 1), 'input_count', n);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_monte_carlo_store(p_run uuid, p_results jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_monte_carlo_runs run WHERE run.id = p_run) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_results IS NULL OR jsonb_typeof(p_results) IS DISTINCT FROM 'object'
     OR (p_results ->> 'p50_finish_days')::numeric IS NULL OR (p_results ->> 'p80_finish_days')::numeric IS NULL
     OR (p_results ->> 'p95_finish_days')::numeric IS NULL OR (p_results ->> 'p50_cost')::numeric IS NULL
     OR (p_results ->> 'p80_cost')::numeric IS NULL OR (p_results ->> 'p95_cost')::numeric IS NULL
     OR (p_results ->> 'p50_finish_days')::numeric > (p_results ->> 'p80_finish_days')::numeric
     OR (p_results ->> 'p80_finish_days')::numeric > (p_results ->> 'p95_finish_days')::numeric
     OR (p_results ->> 'p50_cost')::numeric > (p_results ->> 'p80_cost')::numeric
     OR (p_results ->> 'p80_cost')::numeric > (p_results ->> 'p95_cost')::numeric THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/results', 'invalid', 'P50 <= P80 <= P95 for finish days and for cost.'))));
  END IF;
  INSERT INTO public.pmo_monte_carlo_results (run_id, p50_finish_days, p80_finish_days, p95_finish_days,
      p50_cost, p80_cost, p95_cost, finish_date_p80, basis, stored_by)
  VALUES (p_run, (p_results ->> 'p50_finish_days')::numeric, (p_results ->> 'p80_finish_days')::numeric,
    (p_results ->> 'p95_finish_days')::numeric, (p_results ->> 'p50_cost')::numeric, (p_results ->> 'p80_cost')::numeric,
    (p_results ->> 'p95_cost')::numeric, NULLIF(p_results ->> 'finish_date_p80', '')::date,
    coalesce(NULLIF(btrim(p_results ->> 'basis'), ''), 'seeded_simulation'), public.app_actor())
  ON CONFLICT (run_id) DO UPDATE SET p50_finish_days = EXCLUDED.p50_finish_days, p80_finish_days = EXCLUDED.p80_finish_days,
    p95_finish_days = EXCLUDED.p95_finish_days, p50_cost = EXCLUDED.p50_cost, p80_cost = EXCLUDED.p80_cost,
    p95_cost = EXCLUDED.p95_cost, finish_date_p80 = EXCLUDED.finish_date_p80, basis = EXCLUDED.basis,
    stored_by = EXCLUDED.stored_by, stored_at = now();
  PERFORM public.log_audit_write('pmo_monte_carlo_store', 'monte_carlo_run', p_run::text, NULL,
    jsonb_build_object('run_id', p_run, 'basis', coalesce(NULLIF(btrim(p_results ->> 'basis'), ''), 'seeded_simulation')), btrim(p_reason));
  RETURN public.pmo_monte_carlo_run_json(p_run, public.app_actor());
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_monte_carlo_inputs_project_fk') THEN
    ALTER TABLE public.pmo_monte_carlo_inputs ADD CONSTRAINT pmo_monte_carlo_inputs_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_monte_carlo_runs_portfolio_fk') THEN
    ALTER TABLE public.pmo_monte_carlo_runs ADD CONSTRAINT pmo_monte_carlo_runs_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_monte_carlo_runs', 'pmo_monte_carlo_inputs', 'pmo_monte_carlo_results'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_monte_carlo_runs', 'pmo_monte_carlo_inputs', 'pmo_monte_carlo_results'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_monte_carlo_runs TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_monte_carlo_inputs, public.pmo_monte_carlo_results TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_monte_carlo_run_json(uuid,uuid)', 'pmo_monte_carlo_runs_json(uuid,uuid)',
                           'pmo_monte_carlo_run_create(uuid,integer,integer,bigint,jsonb,jsonb,text)',
                           'pmo_monte_carlo_store(uuid,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_monte_carlo_run_json(uuid,uuid)', 'pmo_monte_carlo_runs_json(uuid,uuid)',
                             'pmo_monte_carlo_run_create(uuid,integer,integer,bigint,jsonb,jsonb,text)',
                             'pmo_monte_carlo_store(uuid,jsonb,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified in data_reset_plan() (delete/sites, or keep
-- for configuration/evidence) and the deleted ones are placed in the delete order of data_reset_core()
-- (children before parents, before the sites). Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_monte_carlo_inputs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_monte_carlo_inputs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_monte_carlo_results'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_monte_carlo_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_monte_carlo_inputs''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_monte_carlo_inputs'', ''pmo_monte_carlo_results'', ''pmo_monte_carlo_runs'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
