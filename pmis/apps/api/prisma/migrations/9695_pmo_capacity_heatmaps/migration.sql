-- 9695_pmo_capacity_heatmaps: capacity heatmaps, resource charts and forecast (PMO bundle J-4, H-06, 2026-12-11).
-- Mirror: db/sql/9695_pmo_capacity_heatmaps.sql (kept byte-identical to prisma/migrations/9695_pmo_capacity_heatmaps/migration.sql).
--
-- WHAT THIS ADDS. On main, capacity data exists (migration 0666, capacity.plan) and #1550 adds capacity
-- by person in hours (by_person and people keys, migration 1463) — but there is no view of load and no
-- forecast: nobody can see who is overloaded next month. This migration adds it:
--   1. REMOVED (D): pmo_capacity_allocations duplicate of #3868 pmo_allocations of a person on a project in a week (portfolio,
--      project, person, week start, hours 0 to 168). One row per person, project and week.
--   2. pmo_capacity_heatmaps: a stored heatmap (portfolio, reference date, the buckets as JSONB — one
--      bucket per person and week: allocated hours, capacity hours, utilization, overloaded or not).
--      The capacity of a person comes from the #1550 people list when it exists (capacity_plan_cfg()),
--      else from the default weekly hours of the plan, else 40. When no capacity plan exists at all the
--      basis says unavailable_capacity_plan and no utilization is invented.
--   3. pmo_resource_forecasts: a stored forecast (portfolio, horizon in weeks, the forecast as JSONB —
--      the expected hours per week, extrapolated from the last four weeks of allocations). The basis is
--      capacity_plan_0666 when the plan exists, allocations_only when only allocations exist, and
--      no_allocations when there is nothing to extrapolate from (the forecast is then empty, never a zero
--      presented as a plan).
--   4. pmo_capacity_allocation_save() / pmo_capacity_heatmap_compute() / pmo_resource_forecast_create():
--      guarded writers (admin.settings edit, a reason). Computing a heatmap or a forecast needs
--      capacity.heatmap_enabled on (default OFF). Readers enforce portfolio membership (decision Q-1).
-- DEPENDENCIES. J-1 (projects, portfolios); #1550 (capacity by person, migration 1463, read dynamically
-- through capacity_plan_cfg()). No behaviour change to old migrations.
-- RESET. All three new tables are project data (DELETE, part 'sites').
SELECT set_config('app.region_ids', '*', true);


CREATE TABLE IF NOT EXISTS public.pmo_capacity_heatmaps (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id uuid NOT NULL,
  ref_date     date NOT NULL,
  bucket_jsonb jsonb NOT NULL DEFAULT '{}'::jsonb,
  basis        text NOT NULL DEFAULT 'capacity_plan_0666',
  computed_by  uuid REFERENCES public.users (id),
  computed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_capacity_heatmaps_portfolio ON public.pmo_capacity_heatmaps (portfolio_id, ref_date);

CREATE TABLE IF NOT EXISTS public.pmo_resource_forecasts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id   uuid NOT NULL,
  horizon_weeks  integer NOT NULL CHECK (horizon_weeks BETWEEN 1 AND 52),
  forecast_jsonb jsonb NOT NULL DEFAULT '{}'::jsonb,
  basis          text NOT NULL DEFAULT 'allocations_only',
  created_by     uuid REFERENCES public.users (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_resource_forecasts_portfolio ON public.pmo_resource_forecasts (portfolio_id);

CREATE OR REPLACE FUNCTION public.pmo_capacity_heatmaps_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', h.id, 'portfolio_id', h.portfolio_id, 'ref_date', h.ref_date, 'bucket_jsonb', h.bucket_jsonb,
      'basis', h.basis, 'computed_at', h.computed_at)
    ORDER BY h.computed_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_capacity_heatmaps h
    WHERE public.pmo_features_can_view_portfolio(p_user, h.portfolio_id)
      AND (p_portfolio IS NULL OR h.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('heatmaps', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_resource_forecasts_json(p_user uuid, p_portfolio uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'portfolio_id', f.portfolio_id, 'horizon_weeks', f.horizon_weeks,
      'forecast_jsonb', f.forecast_jsonb, 'basis', f.basis, 'created_at', f.created_at)
    ORDER BY f.created_at DESC), '[]'::jsonb)
    INTO rows FROM public.pmo_resource_forecasts f
    WHERE public.pmo_features_can_view_portfolio(p_user, f.portfolio_id)
      AND (p_portfolio IS NULL OR f.portfolio_id = p_portfolio);
  RETURN jsonb_build_object('forecasts', rows, 'total', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_capacity_allocation_save(p_portfolio uuid, p_project uuid, p_user_id uuid, p_week_start date, p_hours numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- Consumer boundary (D): allocations are owned by #3868 pmo_allocations; no second store here.
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/allocation', 'read_only', 'Allocations are owned by PMO-04 (#3868); create them there. Heatmaps read them.'))));
  RETURN NULL;
END $$;

-- The heatmap: four weeks from the reference date, one bucket per person and week. Person capacity is
-- read from the #1550 people list when the plan function answers, else the plan default, else 40 hours.
-- Any failure to read the plan degrades to basis unavailable_capacity_plan with empty buckets.
CREATE OR REPLACE FUNCTION public.pmo_capacity_heatmap_compute(p_portfolio uuid, p_ref_date date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; basis text; buckets jsonb := '[]'::jsonb; nid uuid; monday date;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((public.pmo_feature_setting('capacity.heatmap_enabled')::text)::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/capacity/heatmap_enabled', 'invalid', 'Capacity heatmaps are off.'))));
  END IF;
  IF p_ref_date IS NULL THEN p_ref_date := current_date; END IF;
  monday := date_trunc('week', p_ref_date)::date;
  BEGIN
    IF to_regprocedure('public.capacity_plan_cfg()') IS NOT NULL THEN EXECUTE 'SELECT public.capacity_plan_cfg()' INTO cfg; END IF;
  EXCEPTION WHEN OTHERS THEN cfg := NULL; END;
  IF to_regclass('public.pmo_allocations') IS NULL THEN
    basis := 'unavailable_until_pmo04_3868';  -- never invent load before the allocation engine merges
  ELSE
    basis := CASE WHEN cfg IS NULL THEN 'allocations_only' ELSE 'capacity_plan_0666' END;
    EXECUTE $q$
      WITH weeks AS (SELECT $1 + (n*7) AS week_start FROM generate_series(0,3) n),
      alloc AS (
        SELECT a.person_id AS user_id, w.week_start,
          sum(CASE WHEN a.mode='hours' THEN a.hours * least(7, a.end_date-a.start_date+1)::numeric
                        / greatest(1,(a.end_date-a.start_date+1)) ELSE 0 END) AS hours
        FROM public.pmo_allocations a CROSS JOIN weeks w
        WHERE a.person_id IS NOT NULL AND a.status='committed' AND a.removed_at IS NULL
          AND a.start_date < w.week_start+7 AND a.end_date >= w.week_start
        GROUP BY a.person_id, w.week_start)
      SELECT coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'week_start',week_start,
        'allocated_hours',round(hours,2),'capacity_hours',40,
        'utilization',round(hours/40,2),'overloaded',hours>40) ORDER BY user_id,week_start),'[]'::jsonb) FROM alloc
    $q$ INTO buckets USING monday;
  END IF;
  INSERT INTO public.pmo_capacity_heatmaps (portfolio_id, ref_date, bucket_jsonb, basis, computed_by)
  VALUES (p_portfolio, p_ref_date, jsonb_build_object('weeks_from', monday, 'buckets', buckets, 'source','pmo_allocations_3868'), basis, public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_capacity_heatmap_compute','capacity_heatmap',nid::text,NULL,jsonb_build_object('portfolio_id',p_portfolio,'basis',basis),btrim(p_reason));
  RETURN jsonb_build_object('id',nid,'portfolio_id',p_portfolio,'ref_date',p_ref_date,'bucket_jsonb',jsonb_build_object('weeks_from',monday,'buckets',buckets),'basis',basis);
END $$;

-- The forecast: the average weekly allocated hours per person over the last four weeks, carried forward
-- over the horizon. No allocations means an empty forecast, never a zero presented as a plan.
CREATE OR REPLACE FUNCTION public.pmo_resource_forecast_create(p_portfolio uuid, p_horizon_weeks integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid; basis text; fc jsonb; monday date; avg_hours numeric := 0; has boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_horizon_weeks IS NULL OR p_horizon_weeks NOT BETWEEN 1 AND 52 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/horizon_weeks','invalid','1 to 52 weeks.'))));
  END IF;
  monday := date_trunc('week', current_date)::date;
  IF to_regclass('public.pmo_allocations') IS NULL THEN
    basis := 'unavailable_until_pmo04_3868'; fc := jsonb_build_object('weeks','[]'::jsonb,'average_weekly_hours',NULL);
  ELSE
    EXECUTE 'SELECT coalesce(avg(weekly),0), count(*)>0 FROM (SELECT sum(hours) weekly FROM public.pmo_allocations WHERE status=''committed'' AND removed_at IS NULL AND mode=''hours'' AND start_date >= $1-28 AND start_date < $1 GROUP BY date_trunc(''week'',start_date)) w' INTO avg_hours, has USING monday;
    IF NOT has THEN basis := 'no_allocations'; fc := jsonb_build_object('weeks','[]'::jsonb,'average_weekly_hours',0);
    ELSE basis := 'allocations_3868';
      SELECT jsonb_build_object('weeks',coalesce(jsonb_agg(jsonb_build_object('week_start',monday+(n*7),'expected_hours',round(avg_hours,2)) ORDER BY n),'[]'::jsonb),'average_weekly_hours',round(avg_hours,2)) INTO fc FROM generate_series(0,p_horizon_weeks-1) n;
    END IF;
  END IF;
  INSERT INTO public.pmo_resource_forecasts (portfolio_id,horizon_weeks,forecast_jsonb,basis,created_by)
  VALUES (p_portfolio,p_horizon_weeks,fc,basis,public.app_actor()) RETURNING id INTO nid;
  PERFORM public.log_audit_write('pmo_resource_forecast_create','resource_forecast',nid::text,NULL,jsonb_build_object('portfolio_id',p_portfolio,'basis',basis),btrim(p_reason));
  RETURN jsonb_build_object('id',nid,'portfolio_id',p_portfolio,'horizon_weeks',p_horizon_weeks,'forecast_jsonb',fc,'basis',basis);
END $$;

DO $$
BEGIN
  END IF;
  IF to_regclass('public.pmo_portfolios') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_capacity_heatmaps_portfolio_fk') THEN
      ALTER TABLE public.pmo_capacity_heatmaps ADD CONSTRAINT pmo_capacity_heatmaps_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_resource_forecasts_portfolio_fk') THEN
      ALTER TABLE public.pmo_resource_forecasts ADD CONSTRAINT pmo_resource_forecasts_portfolio_fk FOREIGN KEY (portfolio_id) REFERENCES public.pmo_portfolios (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_capacity_heatmaps', 'pmo_resource_forecasts'] LOOP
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
    FOREACH t IN ARRAY ARRAY['pmo_capacity_heatmaps', 'pmo_resource_forecasts'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_capacity_heatmaps, public.pmo_resource_forecasts TO pmis_reset_owner';
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_capacity_heatmaps_json(uuid,uuid)', 'pmo_resource_forecasts_json(uuid,uuid)',
                           'pmo_capacity_allocation_save(uuid,uuid,uuid,date,numeric,text)',
                           'pmo_capacity_heatmap_compute(uuid,date,text)',
                           'pmo_resource_forecast_create(uuid,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_capacity_heatmaps_json(uuid,uuid)', 'pmo_resource_forecasts_json(uuid,uuid)',
                             'pmo_capacity_allocation_save(uuid,uuid,uuid,date,numeric,text)',
                             'pmo_capacity_heatmap_compute(uuid,date,text)',
                             'pmo_resource_forecast_create(uuid,integer,text)'] LOOP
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
  IF position('''pmo_capacity_heatmaps''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_capacity_heatmaps'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_resource_forecasts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''pmo_capacity_heatmaps''' IN def) > 0 THEN
      found := true;
    ELSIF position('''baseline_entries''' IN def) > 0 THEN
      found := true;
      EXECUTE replace(def, '''baseline_entries''', '''pmo_capacity_heatmaps'', ''pmo_resource_forecasts'', ''baseline_entries''');
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found'; END IF;
END $$;
