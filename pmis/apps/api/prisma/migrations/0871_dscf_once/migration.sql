-- 0871: performance of the 0593 site-complexity weighting (review after the 0593 merge; the 1000-site dashboard
-- perf suite went from ~33 s to ~37 s and pages crossed the 2 s standard). No number changes: the coefficients are
-- exactly the 0593 ones. Three parts:
--   1. _dscf is built once per transaction and key (source + weight set + setting) instead of once per dash_core
--      call: dash_snapshot_take loops dash_core over the regions and rebuilt the identical map every time.
--   2. calc_setting('dashboard.site_complexity_weighting') is read once per call (0593 called it per site row).
--   3. The live applicability scan is one pass over task_instances instead of one index probe per task definition.
-- Every block is idempotent.

-- ------------------------------------------------------------------ dash_build_items (live)
DO $$
DECLARE def text;
  old_decl text := $a$AS $function$
BEGIN
  PERFORM public.dash_build_wi(p_ws);$a$;
  new_decl text := $a$AS $function$
DECLARE v_on boolean;
BEGIN
  v_on := coalesce((public.calc_setting('dashboard.site_complexity_weighting', 'true'::jsonb) #>> '{}')::boolean, true);
  PERFORM public.dash_build_wi(p_ws);$a$;
  old_b text := $b$  -- 0593: site-complexity coefficients. Derived from the weight set in force and task applicability:
  -- the item weights whose tasks apply on the site, over the project average, clamped to [0.25, 4].
  DROP TABLE IF EXISTS _dscf;
  CREATE TEMP TABLE _dscf ON COMMIT DROP AS
    WITH site_items AS (
      SELECT DISTINCT s.id AS site_id, w.act, w.item, w.iw
      FROM public.sites s
      JOIN _dwi w ON w.method = 'tasks' AND w.item IS NOT NULL AND w.iw > 0
      JOIN _dwt k ON k.item = w.item
      JOIN public.task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = k.task_code
      JOIN public.task_instances t ON t.site_id = s.id AND t.task_def_id = td.id
      WHERE s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
        AND t.state NOT IN ('na', 'skipped') AND NOT t.is_na
    ), sw AS (SELECT site_id, sum(iw) AS w FROM site_items GROUP BY site_id),
    av AS (SELECT avg(w) AS a FROM sw)
    SELECT sw.site_id,
           CASE WHEN NOT coalesce((public.calc_setting('dashboard.site_complexity_weighting', 'true'::jsonb) #>> '{}')::boolean, true)
                  OR av.a IS NULL OR av.a = 0 THEN 1::numeric
                ELSE greatest(0.25, least(4::numeric, sw.w / av.a)) END AS coeff
    FROM sw CROSS JOIN av;
  CREATE UNIQUE INDEX ON _dscf (site_id);$b$;
  new_b text := $b$  -- 0871: the coefficient map is project-wide and independent of the request's site set, so it is built once per
  -- transaction and key (weight set + setting) and shared by every dash_core call in the same transaction (0593 rebuilt
  -- it per call: ~60 ms, and dash_snapshot_take loops dash_core over the regions). The setting is read once per call
  -- into v_on (0593 called calc_setting per site row). Applicability is one pass over task_instances instead of one
  -- index probe per task definition. The coefficients are exactly the 0593 ones.
  CREATE TEMP TABLE IF NOT EXISTS _dscf_meta (k text PRIMARY KEY) ON COMMIT DROP;
  IF NOT EXISTS (SELECT 1 FROM _dscf_meta WHERE k = 'live|' || p_ws::text || '|' || v_on::text) THEN
    DROP TABLE IF EXISTS _dscf;
    CREATE TEMP TABLE _dscf ON COMMIT DROP AS
      WITH si AS (
        SELECT DISTINCT t.site_id, w.act, w.item, w.iw
        FROM public.task_instances t
        JOIN public.task_definitions td ON td.id = t.task_def_id
        JOIN public.sites s ON s.id = t.site_id AND td.workflow_id = s.workflow_version_id AND s.is_active AND s.overall_status IS DISTINCT FROM 'cancelled'
        JOIN _dwt k ON k.task_code = td.code
        JOIN _dwi w ON w.item = k.item AND w.method = 'tasks' AND w.item IS NOT NULL AND w.iw > 0
        WHERE t.state NOT IN ('na', 'skipped') AND NOT t.is_na
      ), sw AS (SELECT site_id, sum(iw) AS w FROM si GROUP BY site_id),
      av AS (SELECT avg(w) AS a FROM sw)
      SELECT sw.site_id,
             CASE WHEN NOT v_on OR av.a IS NULL OR av.a = 0 THEN 1::numeric
                  ELSE greatest(0.25, least(4::numeric, sw.w / av.a)) END AS coeff
      FROM sw CROSS JOIN av;
    CREATE UNIQUE INDEX ON _dscf (site_id);
    DELETE FROM _dscf_meta;
    INSERT INTO _dscf_meta (k) VALUES ('live|' || p_ws::text || '|' || v_on::text);
  END IF;$b$;
BEGIN
  def := pg_get_functiondef('public.dash_build_items(date, uuid, boolean)'::regprocedure);
  IF position('_dscf_meta' IN def) = 0 THEN
    IF position(old_b IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items(date, uuid, boolean)() has no 0593 _dscf anchor to patch'; END IF;
    IF position(old_decl IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items(date, uuid, boolean)() has no declare anchor to patch'; END IF;
    def := replace(def, old_decl, new_decl);
    def := replace(def, old_b, new_b);
    EXECUTE def;
  END IF;
END $$;

-- ------------------------------------------------------------------ dash_build_items_snap (snapshot dates)
DO $$
DECLARE def text;
  old_decl text := $a$AS $function$
BEGIN
  PERFORM public.dash_build_wi(p_ws);$a$;
  new_decl text := $a$AS $function$
DECLARE v_on boolean;
BEGIN
  v_on := coalesce((public.calc_setting('dashboard.site_complexity_weighting', 'true'::jsonb) #>> '{}')::boolean, true);
  PERFORM public.dash_build_wi(p_ws);$a$;
  old_b text := $b$  -- 0593: the same coefficients as the live build, derived from the snapshot's stored items so a
  -- historical date keeps the coefficients of that date.
  DROP TABLE IF EXISTS _dscf;
  CREATE TEMP TABLE _dscf ON COMMIT DROP AS
    WITH sw AS (
      SELECT ss.site_id, sum(w.iw) AS w
      FROM public.site_snapshots ss CROSS JOIN LATERAL jsonb_each(ss.items) e
      JOIN _dwi w ON w.item = e.key AND w.method = 'tasks' AND w.iw > 0
      WHERE ss.snapshot_date = p_date AND (e.value ->> 1)::bigint > 0
      GROUP BY ss.site_id
    ), av AS (SELECT avg(w) AS a FROM sw)
    SELECT sw.site_id,
           CASE WHEN NOT coalesce((public.calc_setting('dashboard.site_complexity_weighting', 'true'::jsonb) #>> '{}')::boolean, true)
                  OR av.a IS NULL OR av.a = 0 THEN 1::numeric
                ELSE greatest(0.25, least(4::numeric, sw.w / av.a)) END AS coeff
    FROM sw CROSS JOIN av;
  CREATE UNIQUE INDEX ON _dscf (site_id);$b$;
  new_b text := $b$  -- 0871: once per transaction and key (snapshot date + weight set + setting); the setting is read once per call
  -- into v_on (0593 called calc_setting per site row). The coefficients are exactly the 0593 ones.
  CREATE TEMP TABLE IF NOT EXISTS _dscf_meta (k text PRIMARY KEY) ON COMMIT DROP;
  IF NOT EXISTS (SELECT 1 FROM _dscf_meta WHERE k = 'snap|' || p_date::text || '|' || p_ws::text || '|' || v_on::text) THEN
    DROP TABLE IF EXISTS _dscf;
    CREATE TEMP TABLE _dscf ON COMMIT DROP AS
      WITH sw AS (
        SELECT ss.site_id, sum(w.iw) AS w
        FROM public.site_snapshots ss CROSS JOIN LATERAL jsonb_each(ss.items) e
        JOIN _dwi w ON w.item = e.key AND w.method = 'tasks' AND w.iw > 0
        WHERE ss.snapshot_date = p_date AND (e.value ->> 1)::bigint > 0
        GROUP BY ss.site_id
      ), av AS (SELECT avg(w) AS a FROM sw)
      SELECT sw.site_id,
             CASE WHEN NOT v_on OR av.a IS NULL OR av.a = 0 THEN 1::numeric
                  ELSE greatest(0.25, least(4::numeric, sw.w / av.a)) END AS coeff
      FROM sw CROSS JOIN av;
    CREATE UNIQUE INDEX ON _dscf (site_id);
    DELETE FROM _dscf_meta;
    INSERT INTO _dscf_meta (k) VALUES ('snap|' || p_date::text || '|' || p_ws::text || '|' || v_on::text);
  END IF;$b$;
BEGIN
  def := pg_get_functiondef('public.dash_build_items_snap(date, uuid)'::regprocedure);
  IF position('_dscf_meta' IN def) = 0 THEN
    IF position(old_b IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items_snap(date, uuid)() has no 0593 _dscf anchor to patch'; END IF;
    IF position(old_decl IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items_snap(date, uuid)() has no declare anchor to patch'; END IF;
    def := replace(def, old_decl, new_decl);
    def := replace(def, old_b, new_b);
    EXECUTE def;
  END IF;
END $$;
