-- 8079_wh_site_need_lines_batch: one call returns the need lines of many sites (the Warehouse demand rollup read them with one call per site, up to
-- 500). Adds the SECURITY DEFINER function wh_site_need_lines_batch(uuid[]) and grants it to the app roles. The direct EXECUTE on
-- wh_site_need_lines(uuid) stays revoked from the app roles (8932, security case P7-12): demand reads the lines through this batch door
-- (wh_site_dispatch(uuid) stays callable as before), it requires a signed-in
-- actor, and every site passes through wh_site_need_lines, which checks the caller's regions inside (app_region_check), so a site outside the
-- caller's regions adds no row. Capped at 1000 sites per call. No table, no owner change, no permission key.
-- Mirror: db/sql/8079_wh_site_need_lines_batch.sql (kept identical to prisma/migrations/8079_wh_site_need_lines_batch/migration.sql).

CREATE OR REPLACE FUNCTION public.wh_site_need_lines_batch(p_sites uuid[])
RETURNS TABLE (site_ord int, need_unit text, need_group text, rule_status text, unit_source text, units numeric, quantity numeric, need numeric,
  delivered numeric, short numeric, line_status text, missing text, items jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF cardinality(p_sites) > 1000 THEN RAISE EXCEPTION 'at most 1000 sites per call' USING ERRCODE = 'invalid_parameter_value'; END IF;
  RETURN QUERY
    SELECT x.ord::int, l.need_unit, l.need_group, l.rule_status, l.unit_source, l.units, l.quantity, l.need, l.delivered, l.short, l.line_status, l.missing, l.items
    FROM unnest(p_sites) WITH ORDINALITY AS x(id, ord)
    CROSS JOIN LATERAL public.wh_site_need_lines(x.id) l
    ORDER BY x.ord;
END $$;

REVOKE ALL ON FUNCTION public.wh_site_need_lines_batch(uuid[]) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  GRANT EXECUTE ON FUNCTION public.wh_site_need_lines_batch(uuid[]) TO pmis_app;
END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
  GRANT EXECUTE ON FUNCTION public.wh_site_need_lines_batch(uuid[]) TO sham_app;
END IF; END $$;
