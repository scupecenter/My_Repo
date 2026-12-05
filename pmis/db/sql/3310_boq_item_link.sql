-- 3310_boq_item_link: the Warehouse Item of a Contract Quantities line is a checked link (R-1 finding 1; contract 0.15.3310).
-- Mirror: db/sql/3310_boq_item_link.sql (kept identical to prisma/migrations/3310_boq_item_link/migration.sql).
--
-- Until now contract_boq.warehouse_item_id (1130) was free text. The contract baseline (B1, 3270) and the reconciliation match it by the item id, so a typo dropped the line from both with no error.
-- Additive, no data is rewritten:
--   * contract_boq_item_rule(): while the row is in entry and only when the value changed, the value must be the id of an active warehouse item (the primary item; a variant is an alias, Q2),
--     else 422 `link_not_found` on /data/warehouse_item_id. An empty value stays allowed (a line may not map to stock). Old rows are never refused: the check runs only on a changed value.
--   * contract_boq_item_orphans(): read only report, per current line with a value: matched, orphan (the id is no warehouse item) and blank counts, with the orphan lines listed for a person to fix.
--     Operator and ops use only (no grant to the application role), like register_link_orphans().
-- No table, column, policy, role or permission key. The web picker (a select of warehouse items) is part of the same change.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION contract_boq_item_rule() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text;
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NEW.register_key <> 'contract_boq' THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  v := NEW.data ->> 'warehouse_item_id';
  IF coalesce(v, '') = '' THEN
    IF NEW.data ? 'warehouse_item_id' THEN NEW.data := NEW.data - 'warehouse_item_id'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.data ->> 'warehouse_item_id' IS NOT DISTINCT FROM v THEN RETURN NEW; END IF;
  IF v !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR NOT EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = v::uuid AND i.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      public.reg_err_item('/data/warehouse_item_id', 'link_not_found', 'Not an active warehouse item. Pick the item from the list.'))));
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_contract_boq_item ON register_records;
CREATE TRIGGER b_contract_boq_item BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'contract_boq') EXECUTE FUNCTION contract_boq_item_rule();

CREATE OR REPLACE FUNCTION contract_boq_item_orphans() RETURNS TABLE (status text, lines bigint, entity_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH l AS (
    SELECT r.entity_id, coalesce(r.data ->> 'warehouse_item_id', '') AS v
      FROM public.register_records r WHERE r.register_key = 'contract_boq' AND r.is_current AND r.state <> 'voided'
  ), s AS (
    SELECT l.entity_id,
           CASE WHEN l.v = '' THEN 'blank'
                WHEN l.v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND EXISTS (SELECT 1 FROM public.warehouse_items i WHERE i.id = l.v::uuid) THEN 'matched'
                ELSE 'orphan' END AS st
      FROM l)
  SELECT s.st, count(*), CASE WHEN s.st = 'orphan' THEN array_agg(s.entity_id) ELSE NULL END FROM s GROUP BY s.st ORDER BY s.st
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['contract_boq_item_rule()', 'contract_boq_item_orphans()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON FUNCTION contract_boq_item_rule() FROM pmis_app;
    REVOKE ALL ON FUNCTION contract_boq_item_orphans() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('contract_boq_item_link_applied', 'contract_boq', NULL, jsonb_build_object('trigger', 'b_contract_boq_item', 'report', 'contract_boq_item_orphans'), 'Contract Quantities warehouse item link check (migration 3310).');
