-- 1593_wh_order_supplier_door: a warehouse viewer can read the supplier name of the order named on a warehouse document (WH-10 prefill), nothing else of the order.
-- Mirror: db/sql/1593_wh_order_supplier_door.sql (kept identical to prisma/migrations/1593_wh_order_supplier_door/migration.sql).
--
--   WHY. The RMA prefill (GET /warehouse/rma/prefill) adds the supplier of the order that the item's latest warehouse document names. The order is a
--   Procurement register row, which a warehouse-only viewer cannot read, so the supplier came back empty. The party directory itself is already open
--   to every warehouse viewer (the 1517 picker), so the supplier name is not new information for them.
--   WHAT. wh_order_supplier(p_order uuid) returns at most one row: the id and display name of the supplier party of that one current, not voided
--   Procurement order. No other column of the order, no list, no search. The service passes only the order id it read from a warehouse document the
--   caller can already see. SECURITY DEFINER, owner pmis_definer, closed to PUBLIC, executable by pmis_definer and pmis_app. Reads only, writes nothing.
--   Additive: one function.

CREATE OR REPLACE FUNCTION wh_order_supplier(p_order uuid) RETURNS TABLE (party_id text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT ep.id::text, ep.name
  FROM public.register_records o
  JOIN public.external_parties ep ON ep.id = o.external_party_id
  WHERE o.register_key = 'procurement' AND o.entity_id = p_order AND o.is_current AND o.state <> 'voided'
  LIMIT 1
$$;

ALTER FUNCTION wh_order_supplier(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION wh_order_supplier(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wh_order_supplier(uuid) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION wh_order_supplier(uuid) TO pmis_app';
  END IF;
END $$;
