-- 0879 (Package 2, owner-approved 2026-11-29): the site-complexity coefficients derive from _dic, the request's
-- own applicability aggregation, instead of a separate pass over task_instances / site_snapshots (0871 measured
-- that pass at ~40-60 ms per call; from _dic it is ~3-18 ms). An unfiltered request gets exactly the 0593/0871
-- map. A filtered or regional view now averages the coefficient denominator over its in-scope sites and follows
-- the request's exclude-overrides flag, so the weights are consistent with the counts the view shows; the
-- weighted figures of those views change with this migration (owner decision 2026-11-29). The map is
-- scope-local now, so the 0871 per-transaction memoization (_dscf_meta) is removed. Every block is idempotent.

-- ------------------------------------------------------------------ dash_build_items (live)
DO $$
DECLARE def text;
  old_b text := $b$  -- 0871: the coefficient map is project-wide and independent of the request's site set, so it is built once per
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
  new_b text := $b$  -- 0879 (Package 2, owner-approved 2026-11-29): the coefficients derive from _dic, the request's own
  -- applicability aggregation, instead of a separate pass over task_instances. An unfiltered request gets exactly
  -- the 0593/0871 map. A filtered or regional view averages over its in-scope sites and follows the request's
  -- exclude-overrides flag, so the weights match the counts the view shows; those views' weighted figures change.
  -- The map is scope-local now, so the 0871 per-transaction memoization is gone.
  DROP TABLE IF EXISTS _dscf;
  CREATE TEMP TABLE _dscf ON COMMIT DROP AS
    WITH sw AS (
      SELECT d.site_id, sum(w.iw) AS w
      FROM _dic d
      JOIN _dwi w ON w.act = d.act AND w.item = d.item AND w.method = 'tasks' AND w.iw > 0
      WHERE d.applic > 0
      GROUP BY d.site_id
    )
    SELECT site_id,
           CASE WHEN NOT v_on OR a IS NULL OR a = 0 THEN 1::numeric
                ELSE greatest(0.25, least(4::numeric, w / a)) END AS coeff
    FROM (SELECT sw.site_id, sw.w, avg(sw.w) OVER () AS a FROM sw) s;
  CREATE UNIQUE INDEX ON _dscf (site_id);$b$;
BEGIN
  def := pg_get_functiondef('public.dash_build_items(date, uuid, boolean)'::regprocedure);
  IF position('0879 (Package 2' IN def) = 0 THEN
    IF position(old_b IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items(date, uuid, boolean)() has no 0871 _dscf anchor to patch'; END IF;
    def := replace(def, old_b, new_b);
    EXECUTE def;
  END IF;
END $$;

-- ------------------------------------------------------------------ dash_build_items_snap (snapshot dates)
DO $$
DECLARE def text;
  old_b text := $b$  -- 0871: once per transaction and key (snapshot date + weight set + setting); the setting is read once per call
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
  new_b text := $b$  -- 0879 (Package 2, owner-approved 2026-11-29): the coefficients derive from _dic, the snapshot's stored
  -- items of the in-scope sites, instead of a separate pass over site_snapshots for every site that has a row on
  -- that date. An unfiltered historical view over the same sites gets the same map; a filtered or regional
  -- historical view now averages over its in-scope sites, consistent with the live views. The map is scope-local
  -- now, so the 0871 per-transaction memoization is gone.
  DROP TABLE IF EXISTS _dscf;
  CREATE TEMP TABLE _dscf ON COMMIT DROP AS
    WITH sw AS (
      SELECT d.site_id, sum(w.iw) AS w
      FROM _dic d
      JOIN _dwi w ON w.act = d.act AND w.item = d.item AND w.method = 'tasks' AND w.iw > 0
      WHERE d.applic > 0
      GROUP BY d.site_id
    )
    SELECT site_id,
           CASE WHEN NOT v_on OR a IS NULL OR a = 0 THEN 1::numeric
                ELSE greatest(0.25, least(4::numeric, w / a)) END AS coeff
    FROM (SELECT sw.site_id, sw.w, avg(sw.w) OVER () AS a FROM sw) s;
  CREATE UNIQUE INDEX ON _dscf (site_id);$b$;
BEGIN
  def := pg_get_functiondef('public.dash_build_items_snap(date, uuid)'::regprocedure);
  IF position('0879 (Package 2' IN def) = 0 THEN
    IF position(old_b IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items_snap(date, uuid)() has no 0871 _dscf anchor to patch'; END IF;
    def := replace(def, old_b, new_b);
    EXECUTE def;
  END IF;
END $$;
