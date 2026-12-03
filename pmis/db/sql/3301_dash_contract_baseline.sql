-- 3301_dash_contract_baseline: the central warehouse progress of the dashboard reads the one contract baseline (B2 follow-up of B1, migration 3270).
-- Mirror: db/sql/3301_dash_contract_baseline.sql (kept identical to prisma/migrations/3301_dash_contract_baseline/migration.sql).
--
-- Additive and behaviour-preserving when the B1 switch is off or no Contract Quantities line points to the item: the figure is still the item's own contract_qty.
-- When the B1 switch is on and the item has approved current BOQ lines, the dashboard divides posted receipts by that BOQ total, as the item list now shows.
-- wh_contract_qty_internal(item) is the dashboard's own reader: the dashboard build is a system job and a published aggregate, so it does not filter by a caller's regions (nothing is
-- shown per record). It is not granted to the application role. No table, column, policy, role or permission key.

CREATE OR REPLACE FUNCTION wh_contract_qty_internal(p_item uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE own numeric; total numeric; n integer;
BEGIN
  SELECT i.contract_qty INTO own FROM public.warehouse_items i WHERE i.id = p_item;
  IF (public.contract_baseline_cfg() ->> 'boq_wins') = 'true' THEN
    SELECT sum(nullif(r.data ->> 'contract_qty', '')::numeric), count(*)::integer INTO total, n
    FROM public.register_records r
    WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state = 'approved' AND r.data ->> 'warehouse_item_id' = p_item::text;
    IF n > 0 THEN RETURN coalesce(total, 0); END IF;
  END IF;
  RETURN own;
END $$;
ALTER FUNCTION wh_contract_qty_internal(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION wh_contract_qty_internal(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wh_contract_qty_internal(uuid) TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN REVOKE ALL ON FUNCTION wh_contract_qty_internal(uuid) FROM pmis_app; END IF;
END $$;

-- dash_build_items: patched in place and idempotently (anchored on the 0544 central-warehouse block).
DO $$
DECLARE def text; old text := 'SELECT sum(wi.contract_qty) AS contract FROM public.warehouse_items wi';
BEGIN
  def := pg_get_functiondef('public.dash_build_items(date,uuid,boolean)'::regprocedure);
  IF position('wh_contract_qty_internal' IN def) = 0 THEN
    IF position(old IN def) = 0 THEN RAISE EXCEPTION 'dash_build_items() has no central warehouse contract block to patch'; END IF;
    EXECUTE replace(def, old, 'SELECT sum(public.wh_contract_qty_internal(wi.id)) AS contract FROM public.warehouse_items wi');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('dash_contract_baseline_applied', 'warehouse', NULL, jsonb_build_object('function', 'dash_build_items', 'reader', 'wh_contract_qty_internal'), 'Dashboard central warehouse progress reads the contract baseline (migration 3301).');
