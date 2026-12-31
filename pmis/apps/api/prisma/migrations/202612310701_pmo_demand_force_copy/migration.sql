-- 202612310701 (PMO-15): manual drain must create even when auto-create is off, and the
-- born project copies region/owner/budget/type/dates/portfolio where those
-- columns exist. The 2-argument door stays for existing callers.
CREATE OR REPLACE FUNCTION public.pmo_demand_create_project(p_demand_id uuid, p_actor uuid, p_force boolean)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; pid uuid; code text; auto_create boolean; n int;
  col text; site_region int; has_col boolean;
BEGIN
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
  IF to_regclass('public.projects') IS NULL THEN
    INSERT INTO public.pmo_demand_project_queue (demand_id, status) VALUES (p_demand_id, 'pending')
      ON CONFLICT (demand_id) DO NOTHING;
    RETURN NULL;
  END IF;
  code := CASE WHEN d.code LIKE 'PMO-D-%' THEN 'PMO-P-' || substr(d.code, 7)
               ELSE 'PMO-P-' || substr(p_demand_id::text, 1, 8) END;
  FOR n IN 0..2 LOOP
    BEGIN
      EXECUTE 'INSERT INTO public.projects (code, name_en, status, created_by) VALUES ($1, $2, ''draft'', $3) RETURNING id'
        INTO pid USING (CASE WHEN n = 0 THEN code ELSE code || '-' || substr(p_demand_id::text, 1, 8) END), d.title, p_actor;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF n = 2 THEN RAISE; END IF;
    END;
  END LOOP;
  -- Copy the demand facts onto whichever project columns this install has.
  SELECT region_id INTO site_region FROM public.sites WHERE id = d.site_id;
  FOREACH col IN ARRAY ARRAY['region_id','owner_id','manager_id','project_manager_id','budget_amount','budget','funding_amount','project_type','type','due_date','end_date','portfolio_id'] LOOP
    SELECT EXISTS (SELECT 1 FROM information_schema.columns c
      JOIN pg_class pc ON pc.relname = c.table_name
      WHERE c.table_schema = 'public' AND c.table_name = 'projects' AND c.column_name = col
        AND pc.relkind IN ('r','p')) INTO has_col;
    CONTINUE WHEN NOT has_col;
    BEGIN
      IF col = 'region_id' AND site_region IS NOT NULL THEN
        EXECUTE 'UPDATE public.projects SET region_id = $1 WHERE id = $2' USING site_region, pid;
      ELSIF col IN ('owner_id','manager_id','project_manager_id') THEN
        EXECUTE format('UPDATE public.projects SET %I = $1 WHERE id = $2', col) USING d.requested_by, pid;
      ELSIF col IN ('budget_amount','budget','funding_amount') THEN
        EXECUTE format('UPDATE public.projects SET %I = $1 WHERE id = $2', col)
          USING coalesce(d.funding_amount, d.requested_amount), pid;
      ELSIF col IN ('project_type','type') THEN
        EXECUTE format('UPDATE public.projects SET %I = $1 WHERE id = $2 AND %I IS NULL', col, col) USING 'telecom_rollout', pid;
      ELSIF col IN ('due_date','end_date') THEN
        EXECUTE format('UPDATE public.projects SET %I = $1 WHERE id = $2 AND %I IS NULL', col, col) USING (current_date + 180), pid;
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL; -- a narrower column type never blocks creation
    END;
  END LOOP;
  INSERT INTO public.pmo_demand_projects (demand_id, project_id, created_by) VALUES (p_demand_id, pid, p_actor)
    ON CONFLICT (demand_id) DO NOTHING;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'project_id') INTO has_col;
  IF has_col THEN
    EXECUTE 'UPDATE public.sites SET project_id = $1 WHERE id = $2 AND project_id IS NULL' USING pid, d.site_id;
  END IF;
  IF to_regclass('public.pmo_portfolio_projects') IS NOT NULL AND to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    EXECUTE 'INSERT INTO public.pmo_portfolio_projects (portfolio_id, project_id, created_by)
             SELECT id, $1, $2 FROM public.pmo_portfolios WHERE is_default ORDER BY created_at LIMIT 1
             ON CONFLICT (project_id) DO NOTHING' USING pid, p_actor;
  END IF;
  UPDATE public.pmo_demand_project_queue SET status = 'done', processed_at = now(), attempts = attempts + 1
    WHERE demand_id = p_demand_id AND status = 'pending';
  PERFORM public.log_audit_write('pmo_demand_project_created', 'project', pid::text,
    jsonb_build_object('demand_id', p_demand_id, 'forced', coalesce(p_force,false)),
    jsonb_build_object('demand_id', p_demand_id, 'code', code), 'Demand accepted: exactly one project.');
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_demand_create_project(p_demand_id uuid, p_actor uuid)
RETURNS uuid LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.pmo_demand_create_project(p_demand_id, p_actor, false)
$$;

-- Drain passes p_force = true: a human pressing "Create project now" is the
-- decision the auto-create switch was waiting for.
CREATE OR REPLACE FUNCTION public.pmo_demand_project_drain() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0; q int := 0; pid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF to_regclass('public.projects') IS NULL THEN
    RETURN jsonb_build_object('drained', 0,
      'still_queued', (SELECT count(*)::int FROM public.pmo_demand_project_queue WHERE status = 'pending'),
      'reason', 'projects_not_merged');
  END IF;
  FOR r IN SELECT demand_id FROM public.pmo_demand_project_queue WHERE status = 'pending' ORDER BY queued_at FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      pid := public.pmo_demand_create_project(r.demand_id, public.app_actor(), true);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.pmo_demand_project_queue SET status = 'failed', attempts = attempts + 1, last_error = left(SQLERRM, 500),
        processed_at = now() WHERE demand_id = r.demand_id;
      q := q + 1; CONTINUE;
    END;
    IF pid IS NOT NULL THEN n := n + 1; ELSE q := q + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('drained', n, 'still_queued', q);
END $$;

-- Duplicate warning widens to the configured window for the same site.
CREATE OR REPLACE FUNCTION public.pmo_demand_dedupe_check(p_site_id uuid, p_title text, p_requested_by uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.pmo_demands%ROWTYPE; win int;
BEGIN
  win := coalesce((SELECT (value -> 'demand' ->> 'dedup_window_days')::int FROM public.settings WHERE key = 'pmo.path'), 90);
  SELECT * INTO r FROM public.pmo_demands d
    WHERE d.site_id = p_site_id
      AND d.created_at >= now() - make_interval(days => win)
      AND (lower(btrim(d.title)) = lower(btrim(p_title)) OR d.requested_by = p_requested_by)
      AND d.status IN ('submitted', 'scored', 'accepted')
    ORDER BY d.created_at DESC LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object('duplicate', true, 'demand_id', r.id, 'code', r.code, 'status', r.status, 'window_days', win);
  END IF;
  RETURN jsonb_build_object('duplicate', false, 'demand_id', NULL::uuid, 'code', NULL::text, 'status', NULL::text, 'window_days', win);
END $$;

-- Funding quorum pre-check for the accept dialog (votes live in the quorum engine).
CREATE OR REPLACE FUNCTION public.pmo_demand_funding_quorum(p_demand_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d public.pmo_demands%ROWTYPE; ceiling numeric; committed numeric;
BEGIN
  SELECT * INTO d FROM public.pmo_demands WHERE id = p_demand_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_found'); END IF;
  ceiling := (SELECT (value ->> 'funding_ceiling')::numeric FROM public.settings WHERE key = 'pmo.demand');
  SELECT coalesce(sum(funding_amount),0) INTO committed FROM public.pmo_demands WHERE status = 'accepted';
  RETURN jsonb_build_object('ok', ceiling IS NULL OR committed + coalesce(d.funding_amount, d.requested_amount) <= ceiling,
    'funding_ceiling', ceiling, 'committed', committed,
    'requested', coalesce(d.funding_amount, d.requested_amount),
    'headroom', CASE WHEN ceiling IS NULL THEN NULL ELSE ceiling - committed END,
    'decision_source', d.decision_source, 'governance_decision_id', d.governance_decision_id);
END $$;

-- EXECUTE for the new 3-argument overload: 9998 (legacy phase, replayed before this timestamp migration)
-- revokes PUBLIC on pmo_demand_create_project, so without named grants the
-- 2-argument wrapper (owner sham_definer, called by the accept trigger) and
-- the API role (manual create-project door) both get permission denied and
-- every demand accept answers 403. Named grants survive the PUBLIC revoke.
DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.pmo_demand_create_project(uuid, uuid, boolean) FROM PUBLIC;
  FOREACH r IN ARRAY ARRAY['pmis_app','sham_app','pmis_definer','sham_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.pmo_demand_create_project(uuid, uuid, boolean) TO %I', r);
    END IF;
  END LOOP;
END $$;
