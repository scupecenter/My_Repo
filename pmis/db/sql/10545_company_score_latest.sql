-- 10545_company_score_latest (v2, C5-11): the aggregate read behind the health badge in the company list.
-- company_score_latest_json(p_parties uuid[]): for each party, its latest FROZEN monthly company score (K7, migration 1181)
-- with the move against the previous frozen month and the band from the dashboard.health_bands setting (the same edges
-- the health chip uses; a frozen total is on the same 0-100 scale; the setting is read exactly like health_bands_json).
-- A party with no frozen row, or a frozen row with a NULL total, reports has_score false — the list shows no chip,
-- never a grey misleading one. The result keeps the request order (one object per requested party, at most 100).
-- Reads only: no new table, no data_reset change (company_score_history is already covered by 1181).
-- Mirror: apps/api/prisma/migrations/10545_company_score_latest/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION company_score_latest_json(p_parties uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_bands jsonb;
  v_green integer := 85;
  v_amber integer := 70;
BEGIN
  -- Companies are not region data: the rows are readable by whoever may view the Contractors module (the same right
  -- the API checks), or a System Admin.
  IF public.app_actor() IS NULL OR NOT public.app_has_permission(public.app_actor(), 'contractors', 'view') THEN
    RAISE EXCEPTION 'no right to view company scores' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO v_bands FROM public.settings WHERE key = 'dashboard.health_bands';
  v_bands := coalesce(v_bands, '{"green":85,"amber":70}'::jsonb);
  v_green := coalesce((v_bands ->> 'green')::int, 85);
  v_amber := coalesce((v_bands ->> 'amber')::int, 70);
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'party_id', x.party_id,
      'has_score', x.total IS NOT NULL,
      'total', x.total,
      'band', CASE WHEN x.total IS NULL THEN NULL WHEN x.total >= v_green THEN 'green' WHEN x.total >= v_amber THEN 'amber' ELSE 'red' END,
      'period', to_char(x.period, 'YYYY-MM'),
      'previous_total', x.prev_total,
      'direction', CASE WHEN x.total IS NULL OR x.prev_total IS NULL THEN 'none'
                         WHEN x.total > x.prev_total THEN 'up'
                         WHEN x.total < x.prev_total THEN 'down' ELSE 'flat' END,
      'delta', CASE WHEN x.total IS NULL OR x.prev_total IS NULL THEN NULL ELSE x.total - x.prev_total END,
      'rank', x.rank,
      'rank_of', x.rank_of
    ) ORDER BY x.ord)
    FROM (
      SELECT p.party_id, p.ord, h.total, h.period, h.rank, h.rank_of,
             (SELECT h2.total FROM public.company_score_history h2
               WHERE h2.party_id = p.party_id AND h2.period < h.period
               ORDER BY h2.period DESC LIMIT 1) AS prev_total
        FROM unnest(COALESCE(p_parties, '{}'::uuid[])) WITH ORDINALITY AS p(party_id, ord)
        LEFT JOIN LATERAL (
          SELECT h3.total, h3.period, h3.rank, h3.rank_of FROM public.company_score_history h3
           WHERE h3.party_id = p.party_id ORDER BY h3.period DESC LIMIT 1
        ) h ON true
       WHERE p.ord <= 100
    ) x), '[]'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['company_score_latest_json(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION company_score_latest_json(uuid[]) TO pmis_app;
  END IF;
END $$;
