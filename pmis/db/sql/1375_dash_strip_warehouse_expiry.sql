-- 1375: the warehouse item expiry joins the dashboard alerts strip (FINAL-T4 follow-up, after migration 1367).
-- Mirror: db/sql/1375_dash_strip_warehouse_expiry.sql (kept byte-identical).
--
-- WHAT. dash_strip_warehouse_expiry(p_lead) counts the active warehouse items whose expiry_date has passed (expired) or falls within p_lead days (soon). The lead time is the
-- largest lead of the setting entry expiry.radar > warehouse, read by the API as for every other register entry. Derived and read only: no table, no setting, no data change.
--
-- WHO SEES WHAT. warehouse_items is read by definer functions only, so the count is one definer function. The API decides the right (the caller needs the view right on the
-- Warehouse register, as for the radar notice) and the function needs a signed-in caller. Items are central stock with no region, so there is no region filter. search_path is
-- fixed, PUBLIC has no execute. No role or permission changes.
CREATE OR REPLACE FUNCTION dash_strip_warehouse_expiry(p_lead integer, OUT expired integer, OUT soon integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := public.cal_today();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'dashboard: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT count(*) FILTER (WHERE i.expiry_date < today)::integer,
         count(*) FILTER (WHERE i.expiry_date BETWEEN today AND today + greatest(coalesce(p_lead, 0), 0))::integer
    INTO expired, soon
  FROM public.warehouse_items i
  WHERE i.is_active AND i.expiry_date IS NOT NULL;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dash_strip_warehouse_expiry(integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dash_strip_warehouse_expiry(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dash_strip_warehouse_expiry(integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION dash_strip_warehouse_expiry(integer) TO pmis_app; END IF;
END $$;
