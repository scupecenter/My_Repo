-- 9696_pmo_ai_planning: AI-assisted planning and forecast (PMO bundle J-4, H-09, 2026-12-11).
-- Mirror: db/sql/9696_pmo_ai_planning.sql (kept byte-identical to prisma/migrations/9696_pmo_ai_planning/migration.sql).
--
-- WHAT THIS ADDS. On main there is no verified AI planning: the free-form ask of #3799 (POST /ai/ask,
-- migration 9588) answers questions, but nothing forecasts a delay or a cost, and nothing proposes a next
-- action. This migration adds the planning side, without calling any AI provider itself:
--   1. pmo_ai_forecasts: a stored forecast (portfolio, project, kind delay or cost, horizon date, the
--      predicted value, the confidence 0 to 100, the basis, the method). A forecast whose basis is
--      unavailable carries NO predicted value — a null is stored, never a zero presented as a forecast.
--      Cost forecasts are unavailable_until_3872 until the finance carrier lands: there is no finance
--      data on main to forecast a cost from, and this migration does not invent one.
--   2. pmo_ai_next_actions: a next-best-action (portfolio, project, action, priority high/medium/low,
--      the rationale, status open/done/dismissed). Only the transitions open to done and open to
--      dismissed are allowed.
--   3. pmo_ai_assist_calls: the link between a PMO assistant turn and a #3799 ask call (ask_call_id is
--      a LOGICAL reference to the call id ai_call_begin() returns; the calls table of #3799 is not
--      referenced by name, so nothing breaks before #3799 merges). The basis is linked when the ask
--      function exists, unlinked_until_3799 before that. No key, no provider call and no prompt text with
--      secrets is ever stored here: the prompt reference is a label only.
--   4. pmo_ai_forecast_save() / pmo_ai_next_action_save() / pmo_ai_assist_link(): guarded writers
--      (admin.settings edit, a reason). Saving a forecast needs ai.forecast_enabled on (default OFF);
--      the assistant needs ai.assistant_enabled on (default OFF). Readers enforce portfolio membership.
-- DEPENDENCIES. J-1 (projects, portfolios); #3799 (ask calls, migration 9588); #3872 (finance, for cost
-- forecasts). No behaviour change to old migrations. No live AI call is made by this bundle.
-- RESET. All three new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.pmo_ai_forecasts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id    uuid NOT NULL,
  project_id      uuid,
  forecast_kind   text NOT NULL CHECK (forecast_kind IN ('delay', 'cost')),
  horizon_date    date NOT NULL,
  predicted_value numeric,
  confidence_pct  integer NOT NULL CHECK (confidence_pct BETWEEN 0 AND 100),
  basis           text NOT NULL CHECK (char_length(btrim(basis)) BETWEEN 1 AND 100),
  method          text NOT NULL DEFAULT 'rules' CHECK (method IN ('rules', 'ask_linked')),
  created_by      uuid REFERENCES public.users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((predicted_value IS NULL) = (basis LIKE 'unavailable%'))
);
CREATE INDEX IF NOT EXISTS pmo_ai_forecasts_portfolio ON public.pmo_ai_forecasts (portfolio_id);
CREATE INDEX IF NOT EXISTS pmo_ai_forecasts_project ON public.pmo_ai_forecasts (project_id);

CREATE TABLE IF NOT EXISTS public.pmo_ai_next_actions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  project_id  uuid,
  action      text NOT NULL CHECK (char_length(btrim(action)) BETWEEN 1 AND 500),
  priority    text NOT NULL CHECK (priority IN ('high', 'medium', 'low')),
  rationale   text NOT NULL CHECK (char_length(btrim(rationale)) BETWEEN 1 AND 1000),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1)
);
CREATE INDEX IF NOT EXISTS pmo_ai_next_actions_portfolio ON public.pmo_ai_next_actions (portfolio_id);

CREATE TABLE IF NOT EXISTS public.pmo_ai_assist_calls (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ask_call_id uuid,
  feature     text NOT NULL CHECK (feature IN ('forecast', 'next_action', 'assistant')),
  prompt_ref  text NOT NULL CHECK (char_length(btrim(prompt_ref)) BETWEEN 1 AND 200),
  basis       text NOT NULL DEFAULT 'unlinked_until_3799' CHECK (basis IN ('linked', 'unlinked_until_3799')),
  created_by  uuid REFERENCES public.users (id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_ai_assist_calls_ask ON public.pmo_ai_assist_calls (ask_call_id);

CREATE OR REPLACE FUNCTION public.pmo_ai_forecasts_json(p_user uuid, p_portfolio uuid, p_project uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'portfolio_id', f.portfolio_id, 'project_id', f.project_id, 'forecast_kind', f.forecast_kind,
      'horizon_date', f.horizon_date, 'predicted_value', f.predicted_value, 'confidence_pct', f.confidence_pct,
      'basis', f.basis, 'method', f.method, 'created_at', f.created_at)
    ORDER BY f.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_ai_forecasts f
    WHERE public.pmo_features_can_view_portfolio(p_user, f.portfolio_id)
      AND (p_portfolio IS NULL OR f.portfolio_id = p_portfolio)
      AND (p_project IS NULL OR f.project_id = p_project)
      AND (p_kind IS NULL OR f.forecast_kind = p_kind);
  RETURN jsonb_build_object('forecasts', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ai_next_actions_json(p_user uuid, p_portfolio uuid, p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'portfolio_id', a.portfolio_id, 'project_id', a.project_id, 'action', a.action,
      'priority', a.priority, 'rationale', a.rationale, 'status', a.status,
      'row_version', a.row_version, 'created_at', a.created_at, 'updated_at', a.updated_at)
    ORDER BY CASE a.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, a.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_ai_next_actions a
    WHERE public.pmo_features_can_view_portfolio(p_user, a.portfolio_id)
      AND (p_portfolio IS NULL OR a.portfolio_id = p_portfolio)
      AND (p_status IS NULL OR a.status = p_status);
  RETURN jsonb_build_object('next_actions', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ai_forecast_save(p_portfolio uuid, p_project uuid, p_kind text, p_horizon date, p_value numeric, p_confidence integer, p_basis text, p_method text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('ai.forecast_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/ai/forecast_enabled', 'invalid', 'AI forecasting is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('delay', 'cost') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/forecast_kind', 'invalid', 'delay or cost.'))));
  END IF;
  IF p_horizon IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/horizon_date', 'required', 'The horizon date is required.'))));
  END IF;
  IF p_confidence IS NULL OR p_confidence NOT BETWEEN 0 AND 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/confidence_pct', 'invalid', '0 to 100.'))));
  END IF;
  IF p_basis IS NULL OR char_length(btrim(p_basis)) NOT BETWEEN 1 AND 100 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/basis', 'invalid', '1 to 100 characters.'))));
  END IF;
  IF (p_value IS NULL) <> (p_basis LIKE 'unavailable%') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/predicted_value', 'invalid', 'An unavailable forecast carries no value, and a forecast with a value carries a real basis.'))));
  END IF;
  IF p_kind = 'cost' AND p_basis NOT LIKE 'unavailable%' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/basis', 'invalid', 'Cost forecasts are unavailable until the finance carrier lands.'))));
  END IF;
  INSERT INTO public.pmo_ai_forecasts (portfolio_id, project_id, forecast_kind, horizon_date, predicted_value, confidence_pct, basis, method, created_by)
  VALUES (p_portfolio, p_project, p_kind, p_horizon, p_value, p_confidence, btrim(p_basis), coalesce(p_method, 'rules'), public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_ai_forecast_save', 'ai_forecast', nid::text, NULL,
    jsonb_build_object('portfolio_id', p_portfolio, 'project_id', p_project, 'forecast_kind', p_kind, 'basis', btrim(p_basis)), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'portfolio_id', p_portfolio, 'project_id', p_project, 'forecast_kind', p_kind,
    'horizon_date', p_horizon, 'predicted_value', p_value, 'confidence_pct', p_confidence, 'basis', btrim(p_basis), 'method', coalesce(p_method, 'rules'));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ai_next_action_save(p_id uuid, p_portfolio uuid, p_project uuid, p_action text, p_priority text, p_rationale text, p_status text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.pmo_ai_next_actions%ROWTYPE; before jsonb; after jsonb; nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_action IS NULL OR char_length(btrim(p_action)) NOT BETWEEN 1 AND 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/action', 'invalid', '1 to 500 characters.'))));
  END IF;
  IF p_priority IS NULL OR p_priority NOT IN ('high', 'medium', 'low') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/priority', 'invalid', 'high, medium or low.'))));
  END IF;
  IF p_rationale IS NULL OR char_length(btrim(p_rationale)) NOT BETWEEN 1 AND 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/rationale', 'invalid', '1 to 1000 characters.'))));
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('open', 'done', 'dismissed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'open, done or dismissed.'))));
  END IF;
  IF p_id IS NULL THEN
    IF p_status <> 'open' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'A new action starts open.'))));
    END IF;
    INSERT INTO public.pmo_ai_next_actions (portfolio_id, project_id, action, priority, rationale, status, created_by)
    VALUES (p_portfolio, p_project, btrim(p_action), p_priority, btrim(p_rationale), 'open', public.app_actor()) RETURNING id INTO nid;
  ELSE
    SELECT * INTO t FROM public.pmo_ai_next_actions WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF p_version IS NOT NULL AND p_version <> t.row_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    IF t.status <> 'open' AND p_status <> t.status THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/status', 'invalid', 'Only an open action can change status.'))));
    END IF;
    before := jsonb_build_object('id', t.id, 'status', t.status);
    UPDATE public.pmo_ai_next_actions SET portfolio_id = p_portfolio, project_id = p_project, action = btrim(p_action),
      priority = p_priority, rationale = btrim(p_rationale), status = p_status, updated_at = now(), row_version = row_version + 1 WHERE id = p_id;
    nid := p_id;
  END IF;
  after := jsonb_build_object('id', nid, 'status', p_status);
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_ai_next_action_create' ELSE 'pmo_ai_next_action_update' END, 'ai_next_action', nid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_ai_assist_link(p_ask_call_id uuid, p_feature text, p_prompt_ref text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; basis text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('ai.assistant_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/ai/assistant_enabled', 'invalid', 'The PMO assistant is off. Turn it on in Settings > Data > PMO features first.'))));
  END IF;
  IF p_feature IS NULL OR p_feature NOT IN ('forecast', 'next_action', 'assistant') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/feature', 'invalid', 'forecast, next_action or assistant.'))));
  END IF;
  IF p_prompt_ref IS NULL OR char_length(btrim(p_prompt_ref)) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/prompt_ref', 'invalid', '1 to 200 characters.'))));
  END IF;
  basis := CASE WHEN to_regprocedure('public.ai_call_begin(text,text,text,integer,text)') IS NULL THEN 'unlinked_until_3799' ELSE 'linked' END;
  INSERT INTO public.pmo_ai_assist_calls (ask_call_id, feature, prompt_ref, basis, created_by)
  VALUES (p_ask_call_id, p_feature, btrim(p_prompt_ref), basis, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_ai_assist_link', 'ai_assist_call', nid::text, NULL,
    jsonb_build_object('ask_call_id', p_ask_call_id, 'feature', p_feature, 'basis', basis), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'ask_call_id', p_ask_call_id, 'feature', p_feature,
    'prompt_ref', btrim(p_prompt_ref), 'basis', basis);
END $$;

DO $$
BEGIN
  IF to_regclass('public.projects') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_ai_forecasts_project_fk') THEN
      ALTER TABLE public.pmo_ai_forecasts ADD CONSTRAINT pmo_ai_forecasts_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_ai_next_actions_project_fk') THEN
      ALTER TABLE public.pmo_ai_next_actions ADD CONSTRAINT pmo_ai_next_actions_project_fk FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
    END IF;
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_ai_forecasts_portfolio_fk') THEN
      ALTER TABLE public.pmo_ai_forecasts ADD CONSTRAINT pmo_ai_forecasts_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_ai_next_actions_portfolio_fk') THEN
      ALTER TABLE public.pmo_ai_next_actions ADD CONSTRAINT pmo_ai_next_actions_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_ai_forecasts', 'pmo_ai_next_actions', 'pmo_ai_assist_calls'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_ai_forecasts', 'pmo_ai_next_actions', 'pmo_ai_assist_calls'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_ai_next_actions TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_ai_forecasts, public.pmo_ai_assist_calls TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_ai_forecasts_json(uuid,uuid,uuid,text)', 'pmo_ai_next_actions_json(uuid,uuid,text)',
                           'pmo_ai_forecast_save(uuid,uuid,text,date,numeric,integer,text,text,text)',
                           'pmo_ai_next_action_save(uuid,uuid,uuid,text,text,text,text,text,integer)',
                           'pmo_ai_assist_link(uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_ai_forecasts_json(uuid,uuid,uuid,text)', 'pmo_ai_next_actions_json(uuid,uuid,text)',
                             'pmo_ai_forecast_save(uuid,uuid,text,date,numeric,integer,text,text,text)',
                             'pmo_ai_next_action_save(uuid,uuid,uuid,text,text,text,text,text,integer)',
                             'pmo_ai_assist_link(uuid,text,text,text)'] LOOP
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
  IF position('''pmo_ai_forecasts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_ai_forecasts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_ai_next_actions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_ai_assist_calls'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_ai_forecasts''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_ai_forecasts'', ''pmo_ai_next_actions'', ''pmo_ai_assist_calls'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
