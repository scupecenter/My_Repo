-- 9521_dash_milestone_flow: a read of the saved weekly site snapshots per milestone, for the burnup, burndown and cumulative flow views of the dashboard.
-- Mirror: db/sql/9521_dash_milestone_flow.sql (kept identical to prisma/migrations/9521_dash_milestone_flow/migration.sql).
--
-- site_snapshots keeps, for every site and every saved snapshot date, the state of each milestone (done, open or na) and whether its gate was open. This function only
-- counts those frozen values per snapshot date and milestone: applicable (not na), done, open with the gate open (ready to work) and open with the gate closed (waiting).
-- Applicable is the scope line of a burnup, applicable minus done is the burndown, and the three bands are the cumulative flow. Nothing is recomputed from live data,
-- no table, setting or grant is added; it runs as the caller (SECURITY INVOKER), so the region read rule of site_snapshots applies on top of the scope list.

CREATE OR REPLACE FUNCTION dash_milestone_flow(p_scope integer[], p_weeks integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := least(greatest(coalesce(p_weeks, 12), 4), 52); today date := public.cal_today(); from_d date; out_ jsonb;
BEGIN
  from_d := date_trunc('week', today::timestamp)::date - 7 * (n - 1);
  WITH s AS (
    SELECT ss.snapshot_date AS d, e.key AS code, nullif(e.value ->> 'seq', '')::int AS seq, e.value ->> 'state' AS state,
           coalesce((e.value ->> 'gate_open')::boolean, true) AS gate_open
    FROM public.site_snapshots ss CROSS JOIN LATERAL jsonb_each(ss.ms) e
    WHERE ss.snapshot_date >= from_d AND ss.snapshot_date <= today AND ss.overall_status <> 'cancelled'
      AND (p_scope IS NULL OR ss.region_id = ANY (p_scope))
  ), g AS (
    SELECT d, code, min(seq) AS seq,
           count(*) FILTER (WHERE state IS DISTINCT FROM 'na') AS applicable,
           count(*) FILTER (WHERE state = 'done') AS done,
           count(*) FILTER (WHERE state = 'open' AND gate_open) AS ready,
           count(*) FILTER (WHERE state = 'open' AND NOT gate_open) AS waiting
    FROM s GROUP BY d, code
  )
  SELECT jsonb_build_object('weeks', n, 'as_of', today,
    'items', coalesce(jsonb_agg(jsonb_build_object('snapshot_date', d, 'code', code, 'seq', seq, 'applicable', applicable, 'done', done, 'ready', ready, 'waiting', waiting)
                                ORDER BY d, seq NULLS LAST, code), '[]'::jsonb))
  INTO out_ FROM g;
  RETURN out_;
END $$;

DO $$ BEGIN
  REVOKE ALL ON FUNCTION dash_milestone_flow(integer[], integer) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_milestone_flow(integer[], integer) TO pmis_app;
  END IF;
END $$;
