-- 9694_pmo_portfolio_optimization: portfolio balancing and optimization (PMO bundle J-4, H-05, 2026-12-11; decision N-project rule).
-- Mirror: db/sql/9694_pmo_portfolio_optimization.sql (kept byte-identical to prisma/migrations/9694_pmo_portfolio_optimization/migration.sql).
--
-- WHAT THIS ADDS. On main, scenarios change the funding of one demand at a time (PMO-02) — there is no
-- portfolio optimization. This migration adds it:
--   1. pmo_portfolio_scenarios: a portfolio scenario (portfolio, name, status draft or approved, the
--      what-if scenario of #1933 it answers, as a LOGICAL reference: what_if_scenarios is unmerged, so
--      the link is checked dynamically and recorded as unresolved until #1933 lands). A portfolio holds
--      any number of scenarios.
--   2. pmo_scenario_projects: the projects of a scenario (funded or not, the funding amount, the value
--      score 0 to 100 the optimization ranks by). A scenario holds any number of projects (N-project
--      rule: no fixed limit anywhere); a project appears once per scenario.
--   3. pmo_optimization_runs: a stored optimization run (method efficient_frontier or constrained, the
--      budget cap, the result as JSONB — the frontier points and the chosen set). The frontier itself is
--      computed in the API service (greedy by value per funding unit under the cap, must-fund projects
--      first) and stored here; the database checks the stored result: the chosen funding never exceeds
--      the cap, and every chosen project belongs to the scenario.
--   4. pmo_portfolio_scenario_save() / pmo_scenario_project_save() / pmo_optimization_run_store():
--      guarded writers (admin.settings edit, a reason). Storing a run needs optimization.enabled on
--      (default OFF). Readers enforce portfolio membership (decision Q-1).
-- DEPENDENCIES. J-1 (projects, portfolios); #1933 (what-if identity, migration 2681); J-3 item 3f
-- (shared scenario identity — this link is the portfolio side of it). No behaviour change to old migrations.
-- RESET. All three new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_portfolio_scenarios (
  scenario_id uuid, -- identity in #3914 pmo_scenarios (consumer detail only)
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id        uuid NOT NULL,
  name_en             text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar             text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  status              text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved')),
  what_if_scenario_id uuid,
  created_by          uuid REFERENCES public.users (id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  row_version         integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_portfolio_scenarios_portfolio ON public.pmo_portfolio_scenarios (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_scenario_projects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id    uuid NOT NULL REFERENCES public.pmo_portfolio_scenarios (id) ON DELETE CASCADE,
  project_id     uuid NOT NULL,
  funded         boolean NOT NULL DEFAULT true,
  funding_amount numeric NOT NULL DEFAULT 0 CHECK (funding_amount >= 0),
  value_score    numeric NOT NULL DEFAULT 0 CHECK (value_score BETWEEN 0 AND 100),
  note           text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  created_by     uuid REFERENCES public.users (id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario_id, project_id)
);
CREATE INDEX IF NOT EXISTS pmo_scenario_projects_scenario ON public.pmo_scenario_projects (scenario_id);

CREATE TABLE IF NOT EXISTS public.pmo_optimization_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES public.pmo_portfolio_scenarios (id) ON DELETE CASCADE,
  method      text NOT NULL CHECK (method IN ('efficient_frontier', 'constrained')),
  budget_cap  numeric CHECK (budget_cap IS NULL OR budget_cap >= 0),
  status      text NOT NULL DEFAULT 'complete' CHECK (status IN ('complete')),
  result_jsonb jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_optimization_runs_scenario ON public.pmo_optimization_runs (scenario_id);

CREATE OR REPLACE FUNCTION public.pmo_portfolio_scenario_json(p_scenario uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', s.id, 'portfolio_id', s.portfolio_id, 'name_en', s.name_en, 'name_ar', s.name_ar,
      'status', s.status, 'what_if_scenario_id', s.what_if_scenario_id,
      'what_if_basis', CASE WHEN s.what_if_scenario_id IS NULL THEN 'none'
        WHEN to_regclass('public.what_if_scenarios') IS NULL THEN 'unresolved_until_1933' ELSE 'resolved' END,
      'row_version', s.row_version, 'created_at', s.created_at, 'updated_at', s.updated_at,
      'projects', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', sp.id, 'project_id', sp.project_id, 'funded', sp.funded, 'funding_amount', sp.funding_amount,
          'value_score', sp.value_score, 'note', sp.note) ORDER BY sp.value_score DESC, sp.project_id), '[]'::jsonb)
        FROM public.pmo_scenario_projects sp WHERE sp.scenario_id = s.id),
      'runs', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', run.id, 'method', run.method, 'budget_cap', run.budget_cap, 'status', run.status,
          'result_jsonb', run.result_jsonb, 'created_at', run.created_at) ORDER BY run.created_at DESC), '[]'::jsonb)
        FROM public.pmo_optimization_runs run WHERE run.scenario_id = s.id))
    INTO r FROM public.pmo_portfolio_scenarios s WHERE s.id = p_scenario;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.pmo_features_can_view_portfolio(p_user, (r ->> 'portfolio_id')::uuid) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_scenarios_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'portfolio_id', s.portfolio_id, 'name_en', s.name_en, 'name_ar', s.name_ar,
      'status', s.status, 'what_if_scenario_id', s.what_if_scenario_id,
      'row_version', s.row_version, 'created_at', s.created_at, 'updated_at', s.updated_at,
      'project_count', (SELECT count(*)::int FROM public.pmo_scenario_projects sp WHERE sp.scenario_id = s.id),
      'funded_total', (SELECT coalesce(sum(sp.funding_amount), 0)::numeric FROM public.pmo_scenario_projects sp WHERE sp.scenario_id = s.id AND sp.funded))
    ORDER BY s.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_portfolio_scenarios s
    WHERE public.pmo_features_can_view_portfolio(p_user, s.portfolio_id)
      AND (p_portfolio IS NULL OR s.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('scenarios', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_optimization_run_json(p_run uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; sid uuid;
BEGIN
  SELECT scenario_id INTO sid FROM public.pmo_optimization_runs WHERE id = p_run;
  IF sid IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object('id', run.id, 'scenario_id', run.scenario_id, 'method', run.method,
      'budget_cap', run.budget_cap, 'status', run.status, 'result_jsonb', run.result_jsonb, 'created_at', run.created_at)
    INTO r FROM public.pmo_optimization_runs run WHERE run.id = p_run;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_portfolio_scenario_save(p_id uuid, p_portfolio_id uuid, p_name_en text, p_name_ar text, p_status text, p_what_if_id uuid, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_portfolio_scenarios%ROWTYPE; before jsonb; after jsonb; nid uuid; exists_wif boolean;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'approved') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft or approved.'))));
  END IF;
  IF p_what_if_id IS NOT NULL AND to_regclass('public.what_if_scenarios') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.what_if_scenarios w WHERE w.id = $1)' INTO exists_wif USING p_what_if_id;
    IF NOT coalesce(exists_wif, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/what_if_scenario_id', 'unknown', 'No such what-if scenario.'))));
    END IF;
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_portfolio_scenarios (portfolio_id, name_en, name_ar, status, what_if_scenario_id, created_by)
    VALUES (p_portfolio_id, btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), p_status, p_what_if_id, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_portfolio_scenarios WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_portfolio_scenario_json(p_id, public.app_actor());
    UPDATE public.pmo_portfolio_scenarios SET portfolio_id = p_portfolio_id, name_en = btrim(p_name_en),
      name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''), status = p_status, what_if_scenario_id = p_what_if_id,
      updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_portfolio_scenario_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_scenario_create' ELSE 'pmo_scenario_update' END, 'portfolio_scenario', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_scenario_project_save(p_scenario uuid, p_project uuid, p_funded boolean, p_funding numeric, p_value numeric, p_note text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_scenarios s WHERE s.id = p_scenario) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_funding IS NULL OR p_funding < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/funding_amount', 'invalid', 'Zero or above.'))));
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/value_score', 'invalid', '0 to 100.'))));
  END IF;
  INSERT INTO public.pmo_scenario_projects (scenario_id, project_id, funded, funding_amount, value_score, note, created_by)
  VALUES (p_scenario, p_project, coalesce(p_funded, true), p_funding, p_value, NULLIF(btrim(coalesce(p_note, '')), ''), public.app_actor())
  ON CONFLICT (scenario_id, project_id) DO UPDATE SET funded = EXCLUDED.funded, funding_amount = EXCLUDED.funding_amount,
    value_score = EXCLUDED.value_score, note = EXCLUDED.note;
  PERFORM public.log_audit_write('pmo_scenario_project_save', 'portfolio_scenario', p_scenario::text, NULL,
    jsonb_build_object('scenario_id', p_scenario, 'project_id', p_project, 'funded', coalesce(p_funded, true)), btrim(p_reason));
  RETURN public.pmo_portfolio_scenario_json(p_scenario, public.app_actor());
END $$;

-- Store a computed optimization run. The database checks the stored result: every chosen project belongs
-- to the scenario, and the chosen funding never exceeds the cap. Needs optimization.enabled on.
CREATE OR REPLACE FUNCTION public.pmo_optimization_run_store(p_scenario uuid, p_method text, p_budget_cap numeric, p_result jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; chosen numeric; stray int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('optimization.enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/optimization/enabled', 'invalid', 'Portfolio optimization is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.pmo_portfolio_scenarios s WHERE s.id = p_scenario) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_method IS NULL OR p_method NOT IN ('efficient_frontier', 'constrained') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/method', 'invalid', 'efficient_frontier or constrained.'))));
  END IF;
  IF p_result IS NULL OR jsonb_typeof(p_result) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_result -> 'frontier') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_result -> 'chosen') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/result_jsonb', 'invalid', 'A result is {frontier: [...], chosen: [...]}.'))));
  END IF;
  SELECT count(*)::int INTO stray FROM jsonb_array_elements_text(p_result -> 'chosen') x
    WHERE NOT EXISTS (SELECT 1 FROM public.pmo_scenario_projects sp WHERE sp.scenario_id = p_scenario AND sp.project_id = x::uuid);
  IF stray > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/result_jsonb/chosen', 'invalid', 'Every chosen project belongs to the scenario.'))));
  END IF;
  SELECT coalesce(sum(sp.funding_amount), 0)::numeric INTO chosen FROM public.pmo_scenario_projects sp
    WHERE sp.scenario_id = p_scenario AND sp.project_id = ANY (SELECT x::uuid FROM jsonb_array_elements_text(p_result -> 'chosen') x);
  IF p_budget_cap IS NOT NULL AND chosen > p_budget_cap THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/result_jsonb/chosen', 'invalid', 'The chosen funding exceeds the budget cap.'))));
  END IF;
  INSERT INTO public.pmo_optimization_runs (scenario_id, method, budget_cap, result_jsonb, created_by)
  VALUES (p_scenario, p_method, p_budget_cap, p_result, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_optimization_run_store', 'optimization_run', nid::text, NULL,
    jsonb_build_object('scenario_id', p_scenario, 'method', p_method, 'chosen_funding', chosen), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'scenario_id', p_scenario, 'method', p_method, 'budget_cap', p_budget_cap,
    'status', 'complete', 'result_jsonb', p_result, 'chosen_funding', chosen);
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_scenario_projects_project_fk') THEN
      ALTER TABLE public.pmo_scenario_projects ADD CONSTRAINT pmo_scenario_projects_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_portfolio_scenarios_portfolio_fk') THEN
    ALTER TABLE public.pmo_portfolio_scenarios ADD CONSTRAINT pmo_portfolio_scenarios_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.what_if_scenarios') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_portfolio_scenarios_what_if_fk') THEN
    ALTER TABLE public.pmo_portfolio_scenarios ADD CONSTRAINT pmo_portfolio_scenarios_what_if_fk FOREIGN KEY (what_if_scenario_id) REFERENCES public.what_if_scenarios (id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_portfolio_scenarios', 'pmo_scenario_projects', 'pmo_optimization_runs'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_portfolio_scenarios', 'pmo_scenario_projects', 'pmo_optimization_runs'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_portfolio_scenarios TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_scenario_projects, public.pmo_optimization_runs TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_portfolio_scenario_json(uuid,uuid)', 'pmo_portfolio_scenarios_json(uuid,uuid)',
                           'pmo_optimization_run_json(uuid,uuid)',
                           'pmo_portfolio_scenario_save(uuid,uuid,text,text,text,uuid,text,integer)',
                           'pmo_scenario_project_save(uuid,uuid,boolean,numeric,numeric,text,text)',
                           'pmo_optimization_run_store(uuid,text,numeric,jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_portfolio_scenario_json(uuid,uuid)', 'pmo_portfolio_scenarios_json(uuid,uuid)',
                             'pmo_optimization_run_json(uuid,uuid)',
                             'pmo_portfolio_scenario_save(uuid,uuid,text,text,text,uuid,text,integer)',
                             'pmo_scenario_project_save(uuid,uuid,boolean,numeric,numeric,text,text)',
                             'pmo_optimization_run_store(uuid,text,numeric,jsonb,text)'] LOOP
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
  IF position('''pmo_scenario_projects''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_scenario_projects'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_optimization_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_portfolio_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_scenario_projects''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_scenario_projects'', ''pmo_optimization_runs'', ''pmo_portfolio_scenarios'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
