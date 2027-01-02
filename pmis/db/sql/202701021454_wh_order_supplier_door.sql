-- 202701021454_wh_order_supplier_door: a warehouse viewer can read the supplier name of the order named on a warehouse document (WH-10 prefill), nothing else of the order.
-- Mirror: db/sql/202701021454_wh_order_supplier_door.sql (kept identical to prisma/migrations/202701021454_wh_order_supplier_door/migration.sql).
--
--   WHY. The RMA prefill (GET /warehouse/rma/prefill) adds the supplier of the order that the item's latest warehouse document names. The order is a
--   Procurement register row, which a warehouse-only viewer cannot read, so the supplier came back empty. The party directory itself is already open
--   to every warehouse viewer (the 1517 picker), so the supplier name is not new information for them.
--   WHAT. wh_order_supplier(p_order uuid) returns at most one row: the id and display name of the supplier party of that one current, not voided
--   Procurement order. No other column of the order, no list, no search. The service passes only the order id it read from a warehouse document the
--   caller can already see. SECURITY DEFINER, owner sham_definer, closed to PUBLIC, executable by sham_definer and sham_app. Reads only, writes nothing.
--   THE DOOR. Inside the body: no signed-in actor raises insufficient_privilege; the caller needs the warehouse view right (reg_require_grant); and the order
--   must be in the caller's regions (app_region_read), so a viewer of one region does not learn the supplier of another region's order.
--   Additive: one function.

CREATE OR REPLACE FUNCTION wh_order_supplier(p_order uuid) RETURNS TABLE (party_id text, name text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- The door: a signed-in actor with the warehouse view right, and only an order the caller's regions may read (a global order is open to every region).
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.reg_require_grant('warehouse', NULL, 'view');
  RETURN QUERY
  SELECT ep.id::text, ep.name
  FROM public.register_records o
  JOIN public.external_parties ep ON ep.id = o.external_party_id
  WHERE o.register_key = 'procurement' AND o.entity_id = p_order AND o.is_current AND o.state <> 'voided'
    AND public.app_region_read(o.is_global, o.region_id)
  LIMIT 1;
END $$;

ALTER FUNCTION wh_order_supplier(uuid) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION wh_order_supplier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wh_order_supplier(uuid) TO sham_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION wh_order_supplier(uuid) TO sham_app';
  END IF;
END $$;
