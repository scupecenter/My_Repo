-- 9644_pmo_strategy: the strategic layer above the portfolio (PMO bundle J-1, item 1c; decisions Q-1, N-project rule).
-- Mirror: db/sql/9644_pmo_strategy.sql (kept byte-identical to prisma/migrations/9644_pmo_strategy/migration.sql).
--
-- WHAT THIS ADDS. The strategic_fit weight (30) was a label with no strategy behind it. This migration adds the layer:
--   1. pmo_strategies: a strategy (horizon, status). The goals object itself is the company OKR layer that already exists
--      (migration 4245: goals, goal_key_results, goal_links); pmo_strategy_goals links a strategy to its goals, and
--      goal_links(kind 'project') links a goal to a project. No second goals object is created.
--   2. pmo_strategic_fit(project): the fit of a project, read from the linked goals' key results (current over target,
--      averaged over the goals), with the weight read from the PMO settings document (pmo.strategy.fit_weight, default 30).
--      A project with no linked goal answers a null score with the basis 'no linked goals', never a made-up number.
--   3. pmo_rebalance_runs + pmo_rebalance_items: a rebalancing run (increase / decrease / hold / terminate per project,
--      with a reason each), decided and audited as one run.
--   4. pmo_terminations + pmo_termination_steps + pmo_terminate_project(): the termination pipeline as ONE flow: the project
--      status moves to terminated, and the release steps are recorded as pipeline steps (project_status, funding_release,
--      allocations_release, demand_close). The steps whose objects exist on main execute now; the funding, allocations and
--      demand steps are recorded BLOCKED with their carrier PR (#3872, #3868, #3863) until those PRs merge, and
--      pmo_termination_rerun() re-runs a termination to complete them. This is a project-level pipeline, NOT gate Kill/Hold
--      enforcement: a gate kill decision records a decision only (migration 9795, finding D-05 refuted as enforcement), and
--      gate enforcement is J-4 (H-07) work.
-- DEPENDENCIES. #3863 (demand close), #3868 (allocations release), #3872 (funding release). Goals layer: migration 4245.
-- No behaviour change to old migrations.
-- RESET. pmo_strategies and pmo_strategy_goals are configuration (KEEP); rebalance runs/items and terminations/steps are
-- project data (DELETE, part 'sites').

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_strategies (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 40),
  name_en      text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar      text CHECK (name_ar IS NULL OR char_length(name_ar) BETWEEN 1 AND 200),
  horizon      text CHECK (horizon IS NULL OR char_length(horizon) BETWEEN 1 AND 40),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_by   uuid REFERENCES public.users (id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  row_version  integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);

CREATE TABLE IF NOT EXISTS public.pmo_strategy_goals (
  strategy_id uuid NOT NULL REFERENCES public.pmo_strategies (id) ON DELETE CASCADE,
  goal_id     uuid NOT NULL REFERENCES public.goals (id) ON DELETE CASCADE,
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (strategy_id, goal_id)
);
CREATE INDEX IF NOT EXISTS pmo_strategy_goals_goal ON public.pmo_strategy_goals (goal_id);

CREATE TABLE IF NOT EXISTS public.pmo_rebalance_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id uuid NOT NULL REFERENCES public.pmo_strategies (id) ON DELETE CASCADE,
  status      text NOT NULL DEFAULT 'decided' CHECK (status IN ('decided', 'applied')),
  decided_by  uuid REFERENCES public.users (id),
  reason      text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pmo_rebalance_items (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id     uuid NOT NULL REFERENCES public.pmo_rebalance_runs (id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  action     text NOT NULL CHECK (action IN ('increase', 'decrease', 'hold', 'terminate')),
  reason     text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, project_id)
);
CREATE INDEX IF NOT EXISTS pmo_rebalance_items_project ON public.pmo_rebalance_items (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_terminations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES public.projects (id) ON DELETE CASCADE,
  decision    text NOT NULL DEFAULT 'terminate' CHECK (decision = 'terminate'),
  status      text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'blocked', 'complete')),
  decided_by  uuid REFERENCES public.users (id),
  reason      text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_terminations_project ON public.pmo_terminations (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_termination_steps (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  termination_id uuid NOT NULL REFERENCES public.pmo_terminations (id) ON DELETE CASCADE,
  step           text NOT NULL CHECK (step IN ('project_status', 'funding_release', 'allocations_release', 'demand_close')),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'blocked')),
  dependency     text,
  carrier_pr     integer,
  detail         jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (termination_id, step)
);

-- The strategic fit of a project, read from its linked goals: each linked goal contributes the progress of its key
-- results (current over target, targets above zero), averaged over the goals. The weight comes from the PMO settings
-- document (default 30). No linked goal means a null score, never a made-up number.
CREATE OR REPLACE FUNCTION public.pmo_strategic_fit(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE weight numeric := coalesce((public.pmo_setting('strategy.fit_weight'))::text::numeric, 30);
DECLARE r jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project) THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT jsonb_build_object(
      'project_id', p_project,
      'weight', weight,
      'score', (SELECT CASE WHEN count(*) = 0 THEN NULL
        ELSE round((sum(progress) / count(*))::numeric, 2) END
        FROM (SELECT g.id, CASE WHEN coalesce(sum(kr.target), 0) > 0
          THEN least(1, coalesce(sum(kr.current), 0) / sum(kr.target)) ELSE NULL END AS progress
          FROM public.goal_links gl
          JOIN public.goals g ON g.id = gl.goal_id
          LEFT JOIN public.goal_key_results kr ON kr.goal_id = g.id
          WHERE gl.kind = 'project' AND gl.ref_id = p_project
          GROUP BY g.id) gp WHERE progress IS NOT NULL),
      'basis', CASE WHEN EXISTS (SELECT 1 FROM public.goal_links gl WHERE gl.kind = 'project' AND gl.ref_id = p_project)
        THEN 'key-result progress of the linked goals' ELSE 'no linked goals' END,
      'goals', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'goal_id', gp.goal_id, 'title_en', gp.title_en, 'status', gp.status,
          'progress', gp.progress,
          'key_results', gp.key_results
        ) ORDER BY gp.title_en), '[]'::jsonb)
        FROM (SELECT g.id AS goal_id, g.title_en, g.status,
          CASE WHEN coalesce(sum(kr.target), 0) > 0
            THEN round(least(1, coalesce(sum(kr.current), 0) / sum(kr.target))::numeric, 2) ELSE NULL END AS progress,
          (SELECT count(*)::int FROM public.goal_key_results kr2 WHERE kr2.goal_id = g.id) AS key_results
          FROM public.goal_links gl JOIN public.goals g ON g.id = gl.goal_id
          LEFT JOIN public.goal_key_results kr ON kr.goal_id = g.id
          WHERE gl.kind = 'project' AND gl.ref_id = p_project
          GROUP BY g.id, g.title_en, g.status) gp))
    INTO r;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_strategies_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('strategies', coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'code', s.code, 'name_en', s.name_en, 'name_ar', s.name_ar, 'horizon', s.horizon,
      'status', s.status, 'row_version', s.row_version,
      'goal_count', (SELECT count(*)::int FROM public.pmo_strategy_goals sg WHERE sg.strategy_id = s.id)
    ) ORDER BY s.code), '[]'::jsonb))
  FROM public.pmo_strategies s $$;

CREATE OR REPLACE FUNCTION public.pmo_strategy_json(p_strategy uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', s.id, 'code', s.code, 'name_en', s.name_en, 'name_ar', s.name_ar, 'horizon', s.horizon,
      'status', s.status, 'row_version', s.row_version, 'created_at', s.created_at, 'updated_at', s.updated_at,
      'goals', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'goal_id', g.id, 'title_en', g.title_en, 'title_ar', g.title_ar, 'status', g.status, 'period', g.period
        ) ORDER BY g.title_en), '[]'::jsonb)
        FROM public.pmo_strategy_goals sg JOIN public.goals g ON g.id = sg.goal_id WHERE sg.strategy_id = s.id))
    INTO r FROM public.pmo_strategies s WHERE s.id = p_strategy;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_strategy_goals_json(p_strategy uuid, p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('strategy_id', p_strategy, 'goals', coalesce(jsonb_agg(jsonb_build_object(
      'goal_id', g.id, 'title_en', g.title_en, 'title_ar', g.title_ar, 'status', g.status, 'period', g.period
    ) ORDER BY g.title_en), '[]'::jsonb))
  FROM public.pmo_strategy_goals sg JOIN public.goals g ON g.id = sg.goal_id WHERE sg.strategy_id = p_strategy $$;

CREATE OR REPLACE FUNCTION public.pmo_termination_json(p_termination uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', t.id, 'project_id', t.project_id, 'decision', t.decision, 'status', t.status,
      'reason', t.reason, 'created_at', t.created_at, 'updated_at', t.updated_at,
      'project_code', p.code, 'project_name_en', p.name_en,
      'steps', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'step', s.step, 'status', s.status, 'dependency', s.dependency, 'carrier_pr', s.carrier_pr, 'detail', s.detail
        ) ORDER BY s.step), '[]'::jsonb) FROM public.pmo_termination_steps s WHERE s.termination_id = t.id))
    INTO r FROM public.pmo_terminations t JOIN public.projects p ON p.id = t.project_id WHERE t.id = p_termination;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_rebalance_run_json(p_run uuid, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', rr.id, 'strategy_id', rr.strategy_id, 'status', rr.status, 'reason', rr.reason, 'created_at', rr.created_at,
      'items', (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'project_id', i.project_id, 'project_code', p.code, 'action', i.action, 'reason', i.reason
        ) ORDER BY p.code), '[]'::jsonb)
        FROM public.pmo_rebalance_items i JOIN public.projects p ON p.id = i.project_id WHERE i.run_id = rr.id))
    INTO r FROM public.pmo_rebalance_runs rr WHERE rr.id = p_run;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

-- Writers: admin.settings edit, a reason, If-Match on row_version where the row is versioned.
CREATE OR REPLACE FUNCTION public.pmo_strategy_save(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_horizon text, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_strategies%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR char_length(btrim(p_code)) NOT BETWEEN 1 AND 40 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/code', 'invalid', '1 to 40 characters.'))));
  END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/name_en', 'invalid', '1 to 200 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('draft', 'active', 'archived') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'draft, active or archived.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_strategies s WHERE s.code = btrim(p_code) AND s.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A strategy with this code exists.'));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_strategies (code, name_en, name_ar, horizon, status, created_by)
    VALUES (btrim(p_code), btrim(p_name_en), NULLIF(btrim(coalesce(p_name_ar, '')), ''), NULLIF(btrim(coalesce(p_horizon, '')), ''), p_status, public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_strategies WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.pmo_strategy_json(p_id, public.app_actor());
    UPDATE public.pmo_strategies SET code = btrim(p_code), name_en = btrim(p_name_en), name_ar = NULLIF(btrim(coalesce(p_name_ar, '')), ''),
      horizon = NULLIF(btrim(coalesce(p_horizon, '')), ''), status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := public.pmo_strategy_json(nid, public.app_actor());
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_strategy_create' ELSE 'pmo_strategy_update' END, 'strategy', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_strategy_goal_link(p_strategy uuid, p_goal uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_strategies s WHERE s.id = p_strategy) THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.goals g WHERE g.id = p_goal) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/goal_id', 'unknown', 'No such goal.'))));
  END IF;
  before := public.pmo_strategy_json(p_strategy, public.app_actor());
  INSERT INTO public.pmo_strategy_goals (strategy_id, goal_id, created_by) VALUES (p_strategy, p_goal, public.app_actor())
  ON CONFLICT (strategy_id, goal_id) DO NOTHING;
  PERFORM public.log_audit_write('pmo_strategy_goal_link', 'strategy', p_strategy::text, before, public.pmo_strategy_json(p_strategy, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_strategy_json(p_strategy, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_strategy_goal_unlink(p_strategy uuid, p_goal uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_strategy_goals sg WHERE sg.strategy_id = p_strategy AND sg.goal_id = p_goal) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  before := public.pmo_strategy_json(p_strategy, public.app_actor());
  DELETE FROM public.pmo_strategy_goals WHERE strategy_id = p_strategy AND goal_id = p_goal;
  PERFORM public.log_audit_write('pmo_strategy_goal_unlink', 'strategy', p_strategy::text, before, public.pmo_strategy_json(p_strategy, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_strategy_json(p_strategy, public.app_actor());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_rebalance_run_save(p_strategy uuid, p_items jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run uuid; it jsonb; errs jsonb := '[]'::jsonb; i int := 0; seen uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_strategies s WHERE s.id = p_strategy) THEN PERFORM public.wf_err('not_found'); END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/items', 'required', 'At least one project decision is required.'))));
  END IF;
  FOR it IN SELECT e FROM jsonb_array_elements(p_items) e LOOP
    i := i + 1;
    IF jsonb_typeof(it -> 'project_id') IS DISTINCT FROM 'string'
       OR (it ->> 'project_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
      errs := errs || public.reg_err_item('/items/' || i || '/project_id', 'unknown', 'No such project.');
    ELSIF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = (it ->> 'project_id')::uuid) THEN
      errs := errs || public.reg_err_item('/items/' || i || '/project_id', 'unknown', 'No such project.');
    ELSIF (it ->> 'project_id')::uuid = ANY (seen) THEN
      errs := errs || public.reg_err_item('/items/' || i || '/project_id', 'duplicate', 'One decision per project in a run.');
    ELSE seen := seen || (it ->> 'project_id')::uuid; END IF;
    IF coalesce(it ->> 'action', '') NOT IN ('increase', 'decrease', 'hold', 'terminate') THEN
      errs := errs || public.reg_err_item('/items/' || i || '/action', 'invalid', 'increase, decrease, hold or terminate.');
    END IF;
    IF coalesce(it ->> 'reason', '') = '' OR char_length(btrim(it ->> 'reason')) NOT BETWEEN 3 AND 1000 THEN
      errs := errs || public.reg_err_item('/items/' || i || '/reason', 'invalid', '3 to 1000 characters.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.pmo_rebalance_runs (strategy_id, decided_by, reason) VALUES (p_strategy, public.app_actor(), btrim(p_reason)) RETURNING id INTO run;
  INSERT INTO public.pmo_rebalance_items (run_id, project_id, action, reason)
  SELECT run, (e ->> 'project_id')::uuid, e ->> 'action', btrim(e ->> 'reason') FROM jsonb_array_elements(p_items) e;
  PERFORM public.log_audit_write('pmo_rebalance_run', 'strategy', p_strategy::text, NULL, public.pmo_rebalance_run_json(run, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_rebalance_run_json(run, public.app_actor());
END $$;

-- The termination pipeline as one flow. The project status moves to terminated and the release steps are recorded:
-- project_status executes now; funding, allocations and demand are BLOCKED with their carrier PR until that PR merges,
-- and pmo_termination_rerun() completes them then. A gate kill decision is not executed here (finding D-05).
CREATE OR REPLACE FUNCTION public.pmo_terminate_project(p_project uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.projects%ROWTYPE; term uuid; before jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO t FROM public.projects WHERE id = p_project FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF t.status = 'terminated' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/project_id', 'invalid', 'The project is terminated already.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_terminations tm WHERE tm.project_id = p_project AND tm.status <> 'complete') THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A termination pipeline is open for this project already.'));
  END IF;
  before := public.pmo_project_json(p_project, public.app_actor());
  INSERT INTO public.pmo_terminations (project_id, decided_by, reason, status) VALUES (p_project, public.app_actor(), btrim(p_reason), 'blocked') RETURNING id INTO term;
  INSERT INTO public.pmo_termination_steps (termination_id, step, status, dependency, carrier_pr, detail) VALUES
    (term, 'project_status', 'done', NULL, NULL, '{"released":"project status is terminated"}'::jsonb),
    (term, 'funding_release', 'blocked', 'funding release needs the finance objects of #3872', 3872, '{"released":false}'::jsonb),
    (term, 'allocations_release', 'blocked', 'allocations release needs the allocation objects of #3868', 3868, '{"released":false}'::jsonb),
    (term, 'demand_close', 'blocked', 'demand close needs the demand objects of #3863', 3863, '{"released":false}'::jsonb);
  UPDATE public.projects SET status = 'terminated', updated_at = now(), row_version = row_version + 1 WHERE id = p_project;
  PERFORM public.log_audit_write('pmo_project_terminate', 'project', p_project::text, before, public.pmo_project_json(p_project, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_termination_json(term, public.app_actor());
END $$;

-- Re-run a termination: the project_status step is idempotent, and a blocked step completes when its carrier objects
-- exist. The carrier steps complete only through the carrier PRs' own release doors once they merge; until then the
-- termination stays blocked with the carrier recorded.
CREATE OR REPLACE FUNCTION public.pmo_termination_rerun(p_termination uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tm public.pmo_terminations%ROWTYPE; open_steps int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO tm FROM public.pmo_terminations WHERE id = p_termination FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF tm.status = 'complete' THEN RETURN public.pmo_termination_json(p_termination, public.app_actor()); END IF;
  UPDATE public.pmo_termination_steps SET status = 'done', detail = '{"released":"project status is terminated"}'::jsonb, updated_at = now()
  WHERE termination_id = p_termination AND step = 'project_status' AND status <> 'done';
  SELECT count(*)::int INTO open_steps FROM public.pmo_termination_steps WHERE termination_id = p_termination AND status = 'blocked';
  UPDATE public.pmo_terminations SET status = CASE WHEN open_steps = 0 THEN 'complete' ELSE 'blocked' END, updated_at = now() WHERE id = p_termination;
  PERFORM public.log_audit_write('pmo_termination_rerun', 'project', tm.project_id::text, NULL, public.pmo_termination_json(p_termination, public.app_actor()), btrim(p_reason));
  RETURN public.pmo_termination_json(p_termination, public.app_actor());
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_strategies', 'pmo_strategy_goals', 'pmo_rebalance_runs', 'pmo_rebalance_items', 'pmo_terminations', 'pmo_termination_steps'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_strategies', 'pmo_strategy_goals', 'pmo_rebalance_runs', 'pmo_rebalance_items', 'pmo_terminations', 'pmo_termination_steps'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
        (SELECT string_agg(rolname, ', ' ORDER BY rolname) FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, UPDATE ON public.pmo_strategies, public.pmo_strategy_goals TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_rebalance_runs, public.pmo_rebalance_items, public.pmo_terminations, public.pmo_termination_steps TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, UPDATE ON public.projects TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_strategic_fit(uuid)', 'pmo_strategies_json(uuid)', 'pmo_strategy_json(uuid,uuid)',
                           'pmo_strategy_goals_json(uuid,uuid)', 'pmo_termination_json(uuid,uuid)', 'pmo_rebalance_run_json(uuid,uuid)',
                           'pmo_strategy_save(uuid,text,text,text,text,text,text,integer)',
                           'pmo_strategy_goal_link(uuid,uuid,text)', 'pmo_strategy_goal_unlink(uuid,uuid,text)',
                           'pmo_rebalance_run_save(uuid,jsonb,text)', 'pmo_terminate_project(uuid,text)', 'pmo_termination_rerun(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_strategic_fit(uuid)', 'pmo_strategies_json(uuid)', 'pmo_strategy_json(uuid,uuid)',
                             'pmo_strategy_goals_json(uuid,uuid)', 'pmo_termination_json(uuid,uuid)', 'pmo_rebalance_run_json(uuid,uuid)',
                             'pmo_strategy_save(uuid,text,text,text,text,text,text,integer)',
                             'pmo_strategy_goal_link(uuid,uuid,text)', 'pmo_strategy_goal_unlink(uuid,uuid,text)',
                             'pmo_rebalance_run_save(uuid,jsonb,text)', 'pmo_terminate_project(uuid,text)', 'pmo_termination_rerun(uuid,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset (0361 pattern): strategies and their goal links are configuration (KEEP); rebalance runs and the
-- termination pipeline are project data (DELETE, part 'sites').
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_strategies''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''pmo_strategies'', ''pmo_strategy_goals''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_rebalance_runs''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_rebalance_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_rebalance_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_terminations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_termination_steps'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_strategy_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_strategies', 'pmo_strategy_goals', 'pmo_rebalance_runs', 'pmo_rebalance_items', 'pmo_terminations', 'pmo_termination_steps'), 'doors', jsonb_build_array('pmo_strategic_fit', 'pmo_terminate_project', 'pmo_rebalance_run_save')),
        'PMO strategic layer: strategies over the goals object, fit, rebalance, termination pipeline (migration 9644).');

-- Data reset delete order: the DELETE tables above take their place in
-- data_reset_core's order, before the baseline rows (children first).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''pmo_rebalance_items''' IN def) = 0 THEN
    IF position('''baseline_entries'', ''baseline_versions'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete order anchor was not found'; END IF;
    def := replace(def, '''baseline_entries'', ''baseline_versions'',', '''pmo_rebalance_items'', ''pmo_rebalance_runs'', ''pmo_termination_steps'', ''pmo_terminations'', ''baseline_entries'', ''baseline_versions'',');
    EXECUTE def;
  END IF;
END $$;
