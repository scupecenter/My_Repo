-- 202612311843_dom15_demand_project_facts (DOM-15, depends DOM-08):
-- a project born from a demand carries owner (chosen PM, else the
-- requester), go-live date, type and portfolio, and a funding source
-- for the accepted amount linked to the project. The old copy loop
-- looked for columns projects does not have (owner_id, budget,
-- due_date...) and hid every failure; this writes the real columns
-- directly and lets failures surface. Dedupe warns on the same site
-- alone. Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);
ALTER TABLE public.pmo_demands
  ADD COLUMN IF NOT EXISTS project_manager_id uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS project_type text CHECK (project_type IS NULL OR project_type IN ('delivery','program','operations','strategic')),
  ADD COLUMN IF NOT EXISTS go_live_date date,
  ADD COLUMN IF NOT EXISTS portfolio_id uuid REFERENCES public.pmo_portfolios(id),
  ADD COLUMN IF NOT EXISTS funding_currency text NOT NULL DEFAULT 'LYD' CHECK (funding_currency ~ '^[A-Z]{3}$');
ALTER TABLE public.pmo_funding_sources
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.projects(id),
  ADD COLUMN IF NOT EXISTS demand_id uuid REFERENCES public.pmo_demands(id);
CREATE UNIQUE INDEX IF NOT EXISTS pmo_funding_sources_demand_idx
  ON public.pmo_funding_sources (demand_id) WHERE demand_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS pmo_funding_sources_project_idx
  ON public.pmo_funding_sources (project_id) WHERE project_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.pmo_demand_create_project(p_demand_id uuid, p_actor uuid, p_force boolean)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; pid uuid; code text; auto_create boolean; n int;
  site_region int; owner_id uuid; amount numeric;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT project_id INTO pid FROM public.pmo_demand_projects WHERE demand_id = p_demand_id;
  IF FOUND THEN RETURN pid; END IF;
  auto_create := coalesce((SELECT (value -> 'demand' ->> 'auto_create')::boolean FROM public.settings WHERE key = 'pmo.path'), true);
  IF NOT auto_create AND NOT coalesce(p_force, false) THEN
    INSERT INTO public.pmo_demand_project_queue (demand_id, status) VALUES (p_demand_id, 'pending')
      ON CONFLICT (demand_id) DO NOTHING;
    RETURN NULL;
  END IF;
  code := CASE WHEN d.code LIKE 'PMO-D-%' THEN 'PMO-P-' || substr(d.code, 7)
               ELSE 'PMO-P-' || substr(p_demand_id::text, 1, 8) END;
  SELECT region_id INTO site_region FROM public.sites WHERE id = d.site_id;
  owner_id := coalesce(d.project_manager_id, d.requested_by);
  FOR n IN 0..2 LOOP
    BEGIN
      INSERT INTO public.projects (code, name_en, status, created_by, region_id,
          owner_user_id, project_type, go_live_date)
      VALUES ((CASE WHEN n = 0 THEN code ELSE code || '-' || substr(p_demand_id::text, 1, 8) END),
          d.title, 'draft', p_actor, site_region, owner_id,
          coalesce(d.project_type, 'delivery'),
          coalesce(d.go_live_date, current_date + 180))
      RETURNING id INTO pid;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF n = 2 THEN RAISE; END IF;
    END;
  END LOOP;
  INSERT INTO public.project_members (project_id, user_id, created_by)
  VALUES (pid, owner_id, p_actor) ON CONFLICT DO NOTHING;
  amount := coalesce(d.funding_amount, d.requested_amount);
  IF amount IS NOT NULL AND amount > 0 THEN
    INSERT INTO public.pmo_funding_sources (name, site_id, project_id, demand_id,
        currency, committed_amount, status, created_by)
    VALUES ('Demand ' || d.code || ' funding', d.site_id, pid, d.id,
        coalesce(d.funding_currency, 'LYD'), amount, 'active', p_actor)
    ON CONFLICT (demand_id) WHERE demand_id IS NOT NULL
    DO UPDATE SET project_id = EXCLUDED.project_id,
      committed_amount = EXCLUDED.committed_amount, currency = EXCLUDED.currency,
      updated_at = now();
  END IF;
  INSERT INTO public.pmo_demand_projects (demand_id, project_id, created_by) VALUES (p_demand_id, pid, p_actor)
    ON CONFLICT (demand_id) DO NOTHING;
  UPDATE public.sites SET project_id = pid WHERE id = d.site_id AND project_id IS NULL;
  INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
  SELECT coalesce(d.portfolio_id,
           (SELECT id FROM public.pmo_portfolios WHERE is_default ORDER BY created_at LIMIT 1)),
         pid, p_actor
  WHERE coalesce(d.portfolio_id,
           (SELECT id FROM public.pmo_portfolios WHERE is_default ORDER BY created_at LIMIT 1)) IS NOT NULL
  ON CONFLICT (project_id) DO NOTHING;
  UPDATE public.pmo_demand_project_queue SET status = 'done', processed_at = now(), attempts = attempts + 1
    WHERE demand_id = p_demand_id AND status = 'pending';
  PERFORM public.log_audit_write('pmo_demand_project_created', 'project', pid::text,
    jsonb_build_object('demand_id', p_demand_id, 'forced', coalesce(p_force,false)),
    jsonb_build_object('demand_id', p_demand_id, 'code', code, 'owner_user_id', owner_id,
      'funding_amount', amount, 'funding_currency', coalesce(d.funding_currency, 'LYD')),
    'Demand accepted: exactly one project with owner, date and funding.');
  RETURN pid;
END $$;

-- Accept choices ride the decide call: stored on the demand first (same
-- transaction), so the accept trigger births the project with them.
CREATE OR REPLACE FUNCTION public.pmo_demand_decide(p_id uuid, p_decision text,
  p_funding_amount numeric, p_reason text, p_version integer,
  p_governance_decision_id uuid, p_project jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project IS NOT NULL AND p_project <> '{}'::jsonb THEN
    IF nullif(p_project ->> 'project_manager_id', '') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = (p_project ->> 'project_manager_id')::uuid) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(jsonb_build_object('path', '/project_manager_id', 'code', 'invalid',
          'message', 'Project manager not found.'))));
    END IF;
    IF nullif(p_project ->> 'portfolio_id', '') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.pmo_portfolios WHERE id = (p_project ->> 'portfolio_id')::uuid) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(jsonb_build_object('path', '/portfolio_id', 'code', 'invalid',
          'message', 'Portfolio not found.'))));
    END IF;
    UPDATE public.pmo_demands SET
      project_manager_id = coalesce(nullif(p_project ->> 'project_manager_id', '')::uuid, project_manager_id),
      project_type = coalesce(nullif(p_project ->> 'project_type', ''), project_type),
      go_live_date = coalesce(nullif(p_project ->> 'go_live_date', '')::date, go_live_date),
      portfolio_id = coalesce(nullif(p_project ->> 'portfolio_id', '')::uuid, portfolio_id),
      funding_currency = coalesce(nullif(p_project ->> 'funding_currency', ''), funding_currency)
    WHERE id = p_id;
  END IF;
  RETURN public.pmo_demand_decide(p_id, p_decision, p_funding_amount, p_reason, p_version, p_governance_decision_id);
END $$;

-- Duplicate warning: the same site alone warns (reason says why).
CREATE OR REPLACE FUNCTION public.pmo_demand_dedupe_check(p_site_id uuid, p_title text, p_requested_by uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_demands%ROWTYPE; win int; why text;
BEGIN
  win := coalesce((SELECT (value -> 'demand' ->> 'dedup_window_days')::int FROM public.settings WHERE key = 'pmo.path'), 90);
  SELECT * INTO r FROM public.pmo_demands d
    WHERE d.site_id = p_site_id
      AND d.created_at >= now() - make_interval(days => win)
      AND d.status IN ('submitted', 'scored', 'accepted')
    ORDER BY (lower(btrim(d.title)) = lower(btrim(coalesce(p_title, '')))) DESC,
             (d.requested_by = p_requested_by) DESC, d.created_at DESC LIMIT 1;
  IF FOUND THEN
    why := CASE WHEN lower(btrim(r.title)) = lower(btrim(coalesce(p_title, ''))) THEN 'same_site_and_title'
                WHEN r.requested_by = p_requested_by THEN 'same_site_and_requester'
                ELSE 'same_site' END;
    RETURN jsonb_build_object('duplicate', true, 'demand_id', r.id, 'code', r.code,
      'status', r.status, 'window_days', win, 'reason', why);
  END IF;
  RETURN jsonb_build_object('duplicate', false, 'demand_id', NULL::uuid, 'code', NULL::text,
    'status', NULL::text, 'window_days', win, 'reason', NULL);
END $$;

DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.pmo_demand_create_project(uuid, uuid, boolean) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.pmo_demand_decide(uuid,text,numeric,text,integer,uuid,jsonb) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','sham_definer','pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_demand_create_project(uuid, uuid, boolean) TO %I', r);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_demand_decide(uuid,text,numeric,text,integer,uuid,jsonb) TO %I', r);
    END IF;
  END LOOP;
END $$;

-- DOM-15 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['pmo_demand_create_project','pmo_demand_decide','pmo_demand_dedupe_check'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['pmo_demand_create_project','pmo_demand_decide','pmo_demand_dedupe_check'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
