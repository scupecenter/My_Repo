-- 3730_boq_warehouse_item_type: contract_boq.warehouse_item_id becomes a Warehouse item field (links-guard follow-up; no contract change). Additive; no table, no
-- grant, no permission or visibility change, nothing is deleted, no link or config row is added.
-- Mirror: db/sql/3730_boq_warehouse_item_type.sql (kept identical to prisma/migrations/3730_boq_warehouse_item_type/migration.sql).
--
-- Reuses the existing field type `warehouse_item` (the item picker, the label and the inactive-item check of the record save). The stored value is the item id, which is what
-- the finance match already compares with the item id of the warehouse receipt lines, so nothing stored changes. The type is switched only when every stored value of the field
-- is empty or an item id; otherwise the field stays text (the save check reads the value as an id) and a notice says so.
SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.register_fields WHERE register_key = 'contract_boq' AND code = 'warehouse_item_id' AND field_type = 'text') THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM public.register_records r
              WHERE r.register_key = 'contract_boq' AND coalesce(r.data ->> 'warehouse_item_id', '') <> ''
                AND NOT (r.data ->> 'warehouse_item_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                         AND EXISTS (SELECT 1 FROM public.warehouse_items w WHERE w.id::text = lower(r.data ->> 'warehouse_item_id')))) THEN
    RAISE NOTICE '3730: contract_boq.warehouse_item_id holds a value that is not a warehouse item id; the field stays text';
    RETURN;
  END IF;
  UPDATE public.register_fields SET field_type = 'warehouse_item'
   WHERE register_key = 'contract_boq' AND code = 'warehouse_item_id' AND field_type = 'text';
END $$;

SELECT tpl_sync_all();
