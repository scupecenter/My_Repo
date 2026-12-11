-- 10540_site_health_history (C5-10, v2): health score history — site, region and
-- project — for the health badge intelligence. One source, one number: the
-- current score is always the dashboard rollup's own (GET /dashboard/health,
-- M5-6); this migration only stores the daily snapshot of that number and the
-- readers that serve the trend. The snapshot is recorded on read (the trend
-- endpoint records today's row, then reads the previous day), so no scheduler
-- and no background job is involved. A site's score is its region's score
-- (the rollup has no per-site score), so recording a site also records its
-- region; the project key is 'project' (one project rollup on main, the
-- column kept for a future multi-project rollup).
-- Mirror: pmis/apps/api/prisma/migrations/10540_site_health_history/migration.sql
-- (kept byte-identical). Additive: three tables, eight functions, grants.
-- No existing table, permission, role, grant or default changes.

CREATE TABLE IF NOT EXISTS public.site_health_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  computed_date date NOT NULL DEFAULT CURRENT_DATE,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  band text NOT NULL CHECK (band IN ('green', 'amber', 'red')),
  factors jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, computed_date)
);
CREATE INDEX IF NOT EXISTS site_health_history_site_date_idx
  ON public.site_health_history (site_id, computed_date DESC);

CREATE TABLE IF NOT EXISTS public.region_health_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id integer NOT NULL REFERENCES public.regions(id) ON DELETE CASCADE,
  computed_date date NOT NULL DEFAULT CURRENT_DATE,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  band text NOT NULL CHECK (band IN ('green', 'amber', 'red')),
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (region_id, computed_date)
);
CREATE INDEX IF NOT EXISTS region_health_history_region_date_idx
  ON public.region_health_history (region_id, computed_date DESC);

CREATE TABLE IF NOT EXISTS public.project_health_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_key text NOT NULL,
  computed_date date NOT NULL DEFAULT CURRENT_DATE,
  score integer NOT NULL CHECK (score BETWEEN 0 AND 100),
  band text NOT NULL CHECK (band IN ('green', 'amber', 'red')),
  factors jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_key, computed_date)
);
CREATE INDEX IF NOT EXISTS project_health_history_key_date_idx
  ON public.project_health_history (project_key, computed_date DESC);

-- The direction of a move against the previous day: 'up', 'down', 'flat',
-- or 'none' when there is no previous day to compare with.
CREATE OR REPLACE FUNCTION public.health_direction(p_score integer, p_prev integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_prev IS NULL THEN 'none'
    WHEN p_score > p_prev THEN 'up'
    WHEN p_score < p_prev THEN 'down'
    ELSE 'flat' END;
$$;

-- Record today's snapshot of a site (and, because the site score IS its
-- region score, of the region too) and return the move against the latest
-- day before today. Called with the rollup's own numbers; it never computes
-- a score itself.
CREATE OR REPLACE FUNCTION public.site_health_record(
  p_site uuid, p_region integer, p_score integer, p_band text,
  p_factors jsonb DEFAULT '[]'::jsonb, p_computed_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_site record;
  v_prev record;
  v_row record;
  v_region_prev record;
BEGIN
  IF p_site IS NULL OR p_score IS NULL OR p_score < 0 OR p_score > 100
    OR p_band IS NULL OR p_band NOT IN ('green', 'amber', 'red') THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/score', 'invalid', 'score is a whole number from 0 to 100 and band is green, amber or red')));
  END IF;
  SELECT id, region_id INTO v_site FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/site_id', 'not_found', 'the site does not exist')));
  END IF;
  IF v_site.region_id IS DISTINCT FROM p_region THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/region_id', 'invalid', 'the region does not match the site')));
  END IF;
  SELECT score, band INTO v_prev FROM public.site_health_history
    WHERE site_id = p_site AND computed_date < CURRENT_DATE
    ORDER BY computed_date DESC LIMIT 1;
  INSERT INTO public.site_health_history (site_id, computed_date, score, band, factors, computed_at)
    VALUES (p_site, CURRENT_DATE, p_score, p_band, COALESCE(p_factors, '[]'::jsonb), COALESCE(p_computed_at, now()))
    ON CONFLICT (site_id, computed_date) DO UPDATE SET
      score = EXCLUDED.score, band = EXCLUDED.band, factors = EXCLUDED.factors, computed_at = EXCLUDED.computed_at
    RETURNING score, band, computed_at INTO v_row;
  SELECT score, band INTO v_region_prev FROM public.region_health_history
    WHERE region_id = p_region AND computed_date < CURRENT_DATE
    ORDER BY computed_date DESC LIMIT 1;
  INSERT INTO public.region_health_history (region_id, computed_date, score, band, computed_at)
    VALUES (p_region, CURRENT_DATE, p_score, p_band, COALESCE(p_computed_at, now()))
    ON CONFLICT (region_id, computed_date) DO UPDATE SET
      score = EXCLUDED.score, band = EXCLUDED.band, computed_at = EXCLUDED.computed_at;
  RETURN jsonb_build_object(
    'site_id', p_site, 'region_id', p_region,
    'score', v_row.score, 'band', v_row.band,
    'previous_score', v_prev.score, 'previous_band', v_prev.band,
    'direction', public.health_direction(v_row.score, v_prev.score),
    'delta', CASE WHEN v_prev.score IS NULL THEN NULL ELSE v_row.score - v_prev.score END,
    'region_previous_score', v_region_prev.score, 'region_previous_band', v_region_prev.band,
    'computed_at', v_row.computed_at);
END;
$$;

-- Record today's snapshot of a region on its own (the portfolio rollup reads
-- it) and return the move against the latest day before today.
CREATE OR REPLACE FUNCTION public.region_health_record(
  p_region integer, p_score integer, p_band text,
  p_computed_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_prev record;
  v_row record;
BEGIN
  IF p_region IS NULL OR p_score IS NULL OR p_score < 0 OR p_score > 100
    OR p_band IS NULL OR p_band NOT IN ('green', 'amber', 'red') THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/score', 'invalid', 'score is a whole number from 0 to 100 and band is green, amber or red')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.regions WHERE id = p_region) THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/region_id', 'not_found', 'the region does not exist')));
  END IF;
  SELECT score, band INTO v_prev FROM public.region_health_history
    WHERE region_id = p_region AND computed_date < CURRENT_DATE
    ORDER BY computed_date DESC LIMIT 1;
  INSERT INTO public.region_health_history (region_id, computed_date, score, band, computed_at)
    VALUES (p_region, CURRENT_DATE, p_score, p_band, COALESCE(p_computed_at, now()))
    ON CONFLICT (region_id, computed_date) DO UPDATE SET
      score = EXCLUDED.score, band = EXCLUDED.band, computed_at = EXCLUDED.computed_at
    RETURNING score, band, computed_at INTO v_row;
  RETURN jsonb_build_object(
    'region_id', p_region,
    'score', v_row.score, 'band', v_row.band,
    'previous_score', v_prev.score, 'previous_band', v_prev.band,
    'direction', public.health_direction(v_row.score, v_prev.score),
    'delta', CASE WHEN v_prev.score IS NULL THEN NULL ELSE v_row.score - v_prev.score END,
    'computed_at', v_row.computed_at);
END;
$$;

-- Record today's snapshot of the project rollup and return the move against
-- the latest day before today. Called with the rollup's own numbers.
CREATE OR REPLACE FUNCTION public.project_health_record(
  p_key text, p_score integer, p_band text,
  p_factors jsonb DEFAULT '[]'::jsonb, p_computed_at timestamptz DEFAULT now()
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_prev record;
  v_row record;
BEGIN
  IF p_key IS NULL OR btrim(p_key) = '' OR p_score IS NULL OR p_score < 0 OR p_score > 100
    OR p_band IS NULL OR p_band NOT IN ('green', 'amber', 'red') THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/score', 'invalid', 'score is a whole number from 0 to 100 and band is green, amber or red')));
  END IF;
  SELECT score, band INTO v_prev FROM public.project_health_history
    WHERE project_key = p_key AND computed_date < CURRENT_DATE
    ORDER BY computed_date DESC LIMIT 1;
  INSERT INTO public.project_health_history (project_key, computed_date, score, band, factors, computed_at)
    VALUES (p_key, CURRENT_DATE, p_score, p_band, COALESCE(p_factors, '[]'::jsonb), COALESCE(p_computed_at, now()))
    ON CONFLICT (project_key, computed_date) DO UPDATE SET
      score = EXCLUDED.score, band = EXCLUDED.band, factors = EXCLUDED.factors, computed_at = EXCLUDED.computed_at
    RETURNING score, band, computed_at INTO v_row;
  RETURN jsonb_build_object(
    'project_key', p_key,
    'score', v_row.score, 'band', v_row.band,
    'previous_score', v_prev.score, 'previous_band', v_prev.band,
    'direction', public.health_direction(v_row.score, v_prev.score),
    'delta', CASE WHEN v_prev.score IS NULL THEN NULL ELSE v_row.score - v_prev.score END,
    'computed_at', v_row.computed_at);
END;
$$;

-- The daily history of a site, newest first (dashboard.view, the site's region
-- in the caller's region scope). The factors are the rollup components of that day.
CREATE OR REPLACE FUNCTION public.site_health_history_json(p_site uuid, p_limit integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_region integer;
  v_scope integer[];
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 90);
BEGIN
  IF v_actor IS NULL OR NOT public.app_has_permission(v_actor, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  SELECT region_id INTO v_region FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN
    RETURN public.wf_err('validation_failed', jsonb_build_array(public.reg_err_item('/site_id', 'not_found', 'the site does not exist')));
  END IF;
  v_scope := public.wf_actor_regions('dashboard', 'view');
  IF v_scope IS NOT NULL AND NOT (v_region = ANY(v_scope)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(x) FROM (
    SELECT computed_date, score, band, factors, computed_at
    FROM public.site_health_history WHERE site_id = p_site
    ORDER BY computed_date DESC LIMIT v_limit) x), '[]'::jsonb);
END;
$$;

-- The daily history of a region, newest first (dashboard.view, the region in
-- the caller's region scope).
CREATE OR REPLACE FUNCTION public.region_health_history_json(p_region integer, p_limit integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_scope integer[];
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 90);
BEGIN
  IF v_actor IS NULL OR NOT public.app_has_permission(v_actor, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_scope := public.wf_actor_regions('dashboard', 'view');
  IF v_scope IS NOT NULL AND NOT (p_region = ANY(v_scope)) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(x) FROM (
    SELECT computed_date, score, band, computed_at
    FROM public.region_health_history WHERE region_id = p_region
    ORDER BY computed_date DESC LIMIT v_limit) x), '[]'::jsonb);
END;
$$;

-- The daily history of the project rollup, newest first (dashboard.view; the
-- project rollup is global, so no region scope).
CREATE OR REPLACE FUNCTION public.project_health_history_json(p_key text, p_limit integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 90);
BEGIN
  IF v_actor IS NULL OR NOT public.app_has_permission(v_actor, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(x) FROM (
    SELECT computed_date, score, band, factors, computed_at
    FROM public.project_health_history WHERE project_key = p_key
    ORDER BY computed_date DESC LIMIT v_limit) x), '[]'::jsonb);
END;
$$;

-- The previous day's score per region (one row per region that has any day
-- before today), for the portfolio rollup arrows. Regions outside the
-- caller's region scope are silently omitted, never an error.
CREATE OR REPLACE FUNCTION public.region_health_previous_json(p_regions integer[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_actor uuid := public.app_actor();
  v_scope integer[];
BEGIN
  IF v_actor IS NULL OR NOT public.app_has_permission(v_actor, 'dashboard', 'view') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  v_scope := public.wf_actor_regions('dashboard', 'view');
  RETURN COALESCE((SELECT jsonb_agg(x) FROM (
    SELECT DISTINCT ON (h.region_id) h.region_id,
      h.score AS previous_score, h.band AS previous_band
    FROM public.region_health_history h
    WHERE h.region_id = ANY(p_regions) AND h.computed_date < CURRENT_DATE
      AND (v_scope IS NULL OR h.region_id = ANY(v_scope))
    ORDER BY h.region_id, h.computed_date DESC) x), '[]'::jsonb);
END;
$$;

ALTER TABLE public.site_health_history OWNER TO pmis_definer;
ALTER TABLE public.region_health_history OWNER TO pmis_definer;
ALTER TABLE public.project_health_history OWNER TO pmis_definer;
ALTER FUNCTION public.health_direction(integer, integer) OWNER TO pmis_definer;
ALTER FUNCTION public.site_health_record(uuid, integer, integer, text, jsonb, timestamptz) OWNER TO pmis_definer;
ALTER FUNCTION public.region_health_record(integer, integer, text, timestamptz) OWNER TO pmis_definer;
ALTER FUNCTION public.project_health_record(text, integer, text, jsonb, timestamptz) OWNER TO pmis_definer;
ALTER FUNCTION public.site_health_history_json(uuid, integer) OWNER TO pmis_definer;
ALTER FUNCTION public.region_health_history_json(integer, integer) OWNER TO pmis_definer;
ALTER FUNCTION public.project_health_history_json(text, integer) OWNER TO pmis_definer;
ALTER FUNCTION public.region_health_previous_json(integer[]) OWNER TO pmis_definer;

ALTER TABLE public.site_health_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.region_health_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_health_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.site_health_history FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.site_health_history TO pmis_definer;
REVOKE ALL ON public.site_health_history FROM pmis_app;
REVOKE ALL ON public.region_health_history FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.region_health_history TO pmis_definer;
REVOKE ALL ON public.region_health_history FROM pmis_app;
REVOKE ALL ON public.project_health_history FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.project_health_history TO pmis_definer;
REVOKE ALL ON public.project_health_history FROM pmis_app;

GRANT EXECUTE ON FUNCTION public.health_direction(integer, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.site_health_record(uuid, integer, integer, text, jsonb, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.region_health_record(integer, integer, text, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.project_health_record(text, integer, text, jsonb, timestamptz) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.site_health_history_json(uuid, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.region_health_history_json(integer, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.project_health_history_json(text, integer) TO pmis_app;
GRANT EXECUTE ON FUNCTION public.region_health_previous_json(integer[]) TO pmis_app;

-- The data reset deletes the derived daily snapshots with the KPI part (the
-- same place the frozen company scores live): the snapshots are recomputed
-- from the rollup on the next read, so nothing of record is lost.
-- data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
  anchor text := '(''progress_snapshots'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_health_history''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor progress_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''site_health_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''), (''region_health_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']''), (''project_health_history'', ''delete'', ''kpi'', ''ARRAY[''''kpi'''']'')');
    EXECUTE def;
  END IF;
END $$;

-- The delete order of data_reset_core lists every table once (it stops on a
-- table without a place): the health snapshots go with the baselines, like
-- the plan freezes of 0621. The stored text is patched in place, first match
-- only, idempotently (0621 pattern). The snapshots only reference sites and
-- regions, which the reset deletes with CASCADE.
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('site_health_history' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''site_health_history'', ''region_health_history'', ''project_health_history'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.site_health_history TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.region_health_history TO pmis_reset_owner;
GRANT SELECT, DELETE ON public.project_health_history TO pmis_reset_owner;
