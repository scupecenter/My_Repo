-- WH Complete Units (spec dashboard-kpis PX-07, gap G-D19; rules.md section 7): per need unit (Cambium Sector and Intracom Sector separate) and need group: Need, Dispatched, Remaining Need,
-- Available (warehouse on hand minus reserved) and Shortfall = max(0, Remaining Need - Available) (the formula is the ASSUMPTION of rules.md section 7), plus the sites whose rule is still pending configuration.
-- Read-only, additive. Built on wh_site_need_lines (need and posted TE DN minus TE RN per site) and wh_stock_levels (available), so it never disagrees with the warehouse screens.
-- Project-wide (D72): the dashboard filters are ignored; the caller's own regions still apply, because wh_site_need_lines checks them (no access is widened). Cancelled and inactive sites are left out (Q281).
-- Available counts the central stock once per item. No setting, grant or table.
CREATE OR REPLACE FUNCTION dash_wh_units()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_ jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'dash_wh_units: a signed-in actor is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH ls AS (
    SELECT s.id AS site_id, l.need_unit, l.need_group, l.rule_status, l.need, l.delivered, l.short, l.line_status, l.items
    FROM public.sites s CROSS JOIN LATERAL public.wh_site_need_lines(s.id) l
    WHERE s.is_active AND s.overall_status::text <> 'cancelled'
  ), grp AS (
    SELECT need_unit, need_group,
      count(DISTINCT site_id)::int AS sites,
      coalesce(sum(need), 0) AS need,
      coalesce(sum(delivered) FILTER (WHERE need IS NOT NULL), 0) AS dispatched,
      coalesce(sum(short), 0) AS remaining,
      count(DISTINCT site_id) FILTER (WHERE rule_status <> 'confirmed' OR line_status = 'pending_configuration')::int AS pending_sites
    FROM ls GROUP BY need_unit, need_group
  ), its AS (
    SELECT DISTINCT x.need_unit, x.need_group, (e ->> 'item_id')::uuid AS item_id
    FROM ls x CROSS JOIN LATERAL jsonb_array_elements(x.items) e
  ), av AS (
    SELECT i.need_unit, i.need_group, coalesce(sum(sl.available), 0) AS available
    FROM its i LEFT JOIN LATERAL (SELECT available FROM public.wh_stock_levels(i.item_id, NULL) LIMIT 1) sl ON true
    GROUP BY i.need_unit, i.need_group
  )
  SELECT jsonb_build_object('project_wide', true, 'items', coalesce(jsonb_agg(jsonb_build_object(
      'need_unit', g.need_unit, 'need_group', g.need_group, 'sites', g.sites, 'need', g.need, 'dispatched', g.dispatched, 'remaining', g.remaining,
      'available', coalesce(a.available, 0), 'shortfall', greatest(0, g.remaining - coalesce(a.available, 0)), 'pending_sites', g.pending_sites)
      ORDER BY g.need_unit COLLATE "C", g.need_group COLLATE "C"), '[]'::jsonb))
  INTO out_ FROM grp g LEFT JOIN av a ON a.need_unit = g.need_unit AND a.need_group = g.need_group;
  RETURN out_;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_wh_units() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_wh_units() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_wh_units() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION dash_wh_units() TO pmis_app;
  END IF;
END $$;
