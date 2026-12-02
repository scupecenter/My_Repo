-- 2782_warehouse_item_cost (contract 0.15.2782, settings review item 19, stage 2c): an optional unit cost and its currency on the warehouse item.
-- Mirror: db/sql/2782_warehouse_item_cost.sql (kept identical to prisma/migrations/2782_warehouse_item_cost/migration.sql).
--
--   1. warehouse_items.unit_cost numeric NULL (0 to 1e12) and warehouse_items.cost_currency text NULL (three capitals; empty = the base currency). Optional, additive: an item without a cost reads as before.
--   2. The item master writer (admin_save_warehouse_item, 1367 text plus the two fields) and wh_item_json (1367 text plus the two fields) carry them, so a cost is audited and history-restorable like the other
--      item fields. The currency must be an active currency of Settings > Currencies. Nothing is converted and no stock value is computed.
-- No new table, endpoint, grant or permission (the existing writer: System Admin or a delegate of warehouse_items.edit, reason, audited, versioned). Two functions replaced whole, owner pmis_definer as before.
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE.

ALTER TABLE warehouse_items ADD COLUMN IF NOT EXISTS unit_cost numeric(18, 3) CHECK (unit_cost IS NULL OR (unit_cost >= 0 AND unit_cost <= 1000000000000));
ALTER TABLE warehouse_items ADD COLUMN IF NOT EXISTS cost_currency text CHECK (cost_currency IS NULL OR cost_currency ~ '^[A-Z]{3}$');
COMMENT ON COLUMN warehouse_items.unit_cost IS '2782: optional cost of one unit, in cost_currency (empty = the base currency). Nothing is converted.';

CREATE OR REPLACE FUNCTION admin_save_warehouse_item(p_id uuid, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE i public.warehouse_items%ROWTYPE; old_i public.warehouse_items%ROWTYPE; iid uuid; before jsonb; used boolean; pend boolean; rule jsonb; n int := 0; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch ? 'code_source' AND coalesce(p_patch ->> 'code_source', '') NOT IN ('master', 'internal_provisional') THEN
    errs := errs || public.reg_err_item('/code_source', 'not_in_list', 'master or internal_provisional.');
  END IF;
  IF p_patch ? 'need_rules' THEN
    IF jsonb_typeof(p_patch -> 'need_rules') <> 'array' THEN errs := errs || public.reg_err_item('/need_rules', 'invalid', 'A list.');
    ELSE
      FOR rule IN SELECT * FROM jsonb_array_elements(p_patch -> 'need_rules') LOOP
        errs := errs || public.wh_need_rule_errors(rule, '/need_rules/' || n);
        n := n + 1;
      END LOOP;
      n := 0;
    END IF;
  END IF;
  IF p_patch ? 'unit_cost' AND jsonb_typeof(p_patch -> 'unit_cost') <> 'null'
     AND (jsonb_typeof(p_patch -> 'unit_cost') <> 'number' OR (p_patch ->> 'unit_cost')::numeric < 0 OR (p_patch ->> 'unit_cost')::numeric > 1000000000000) THEN
    errs := errs || public.reg_err_item('/unit_cost', 'out_of_range', 'A number from 0 to 1e12, or empty.');
  END IF;
  IF p_patch ? 'cost_currency' AND jsonb_typeof(p_patch -> 'cost_currency') <> 'null' AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(public.currencies_json() -> 'list') c WHERE c ->> 'code' = p_patch ->> 'cost_currency' AND (c ->> 'active')::boolean) THEN
    errs := errs || public.reg_err_item('/cost_currency', 'invalid', 'An active listed currency, or empty (the base currency).');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.warehouse_items x WHERE x.item_code = p_patch ->> 'code') THEN
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'An item with this code exists already.'));
    END IF;
    INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date, unit_cost, cost_currency)
    VALUES (p_patch ->> 'code', coalesce(p_patch ->> 'category', 'General'), p_patch ->> 'name_en', p_patch ->> 'name_ar', p_patch ->> 'uom', coalesce((p_patch ->> 'serial_tracked')::boolean, false),
            p_patch ->> 'manufacturer', (p_patch ->> 'contract_qty')::numeric, (p_patch ->> 'planned_delivery_date')::date, p_patch ->> 'progress_item_code', coalesce((p_patch ->> 'is_active')::boolean, true),
            coalesce(p_patch ->> 'code_source', 'internal_provisional'), (p_patch ->> 'expiry_date')::date,
            (p_patch ->> 'unit_cost')::numeric, nullif(p_patch ->> 'cost_currency', ''))
    RETURNING * INTO i;
    iid := i.id;
    before := NULL;
  ELSE
    SELECT * INTO old_i FROM public.warehouse_items WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The item does not exist.')); END IF;
    IF p_version IS NOT NULL AND p_version <> old_i.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := public.wh_item_json(old_i);
    used := EXISTS (SELECT 1 FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id WHERE li.item_id = p_id AND m.status <> 'cancelled')
            OR EXISTS (SELECT 1 FROM public.warehouse_serials s WHERE s.item_id = p_id);
    pend := EXISTS (SELECT 1 FROM public.wh_movement_lines li JOIN public.wh_movements m ON m.id = li.movement_id WHERE li.item_id = p_id AND m.status = 'pending');
    IF used AND ((p_patch ? 'uom' AND p_patch ->> 'uom' IS DISTINCT FROM old_i.unit) OR (p_patch ? 'serial_tracked' AND (p_patch ->> 'serial_tracked')::boolean IS DISTINCT FROM old_i.serialised)) THEN
      PERFORM public.wf_err('item_in_use', jsonb_build_object('detail', 'This item has movements: its unit and serial tracking can no longer change.',
        'errors', public.reg_err_item('/uom', 'item_in_use', 'The unit and the serial tracking of an item with movements are fixed.')));
    END IF;
    IF pend AND p_patch ? 'is_active' AND (p_patch ->> 'is_active')::boolean = false THEN
      PERFORM public.wf_err('item_in_use', jsonb_build_object('detail', 'This item has pending movements: it cannot be deactivated yet.',
        'errors', public.reg_err_item('/is_active', 'item_in_use', 'Finish or cancel the pending movements first.')));
    END IF;
    UPDATE public.warehouse_items SET
      name = coalesce(p_patch ->> 'name_en', name),
      name_ar = CASE WHEN p_patch ? 'name_ar' THEN p_patch ->> 'name_ar' ELSE name_ar END,
      unit = coalesce(p_patch ->> 'uom', unit),
      item_group = coalesce(p_patch ->> 'category', item_group),
      serialised = coalesce((p_patch ->> 'serial_tracked')::boolean, serialised),
      manufacturer = CASE WHEN p_patch ? 'manufacturer' THEN p_patch ->> 'manufacturer' ELSE manufacturer END,
      contract_qty = CASE WHEN p_patch ? 'contract_qty' THEN (p_patch ->> 'contract_qty')::numeric ELSE contract_qty END,
      planned_delivery_date = CASE WHEN p_patch ? 'planned_delivery_date' THEN (p_patch ->> 'planned_delivery_date')::date ELSE planned_delivery_date END,
      progress_item_code = CASE WHEN p_patch ? 'progress_item_code' THEN p_patch ->> 'progress_item_code' ELSE progress_item_code END,
      expiry_date = CASE WHEN p_patch ? 'expiry_date' THEN (p_patch ->> 'expiry_date')::date ELSE expiry_date END,
      unit_cost = CASE WHEN p_patch ? 'unit_cost' THEN (p_patch ->> 'unit_cost')::numeric ELSE unit_cost END,
      cost_currency = CASE WHEN p_patch ? 'cost_currency' THEN nullif(p_patch ->> 'cost_currency', '') ELSE cost_currency END,
      code_source = coalesce(p_patch ->> 'code_source', code_source),
      is_active = coalesce((p_patch ->> 'is_active')::boolean, is_active),
      version = version + 1, updated_at = now()
    WHERE id = p_id RETURNING * INTO i;
    iid := p_id;
  END IF;
  IF p_patch ? 'need_rules' THEN
    DELETE FROM public.warehouse_item_need_rules WHERE item_id = iid;
    FOR rule IN SELECT * FROM jsonb_array_elements(p_patch -> 'need_rules') LOOP
      n := n + 1;
      INSERT INTO public.warehouse_item_need_rules (item_id, need_unit, quantity, quantity_rule, applies_when, sort_order, status)
      VALUES (iid, btrim(rule ->> 'need_unit'), (rule ->> 'quantity')::numeric, nullif(rule -> 'quantity_rule', 'null'::jsonb), nullif(rule -> 'applies_when', 'null'::jsonb), n,
              coalesce(rule ->> 'status', 'pending_configuration'));
    END LOOP;
    SELECT * INTO i FROM public.warehouse_items WHERE id = iid;
  END IF;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'warehouse_item_create' WHEN (p_patch ->> 'is_active') = 'false' THEN 'warehouse_item_deactivate' ELSE 'warehouse_item_update' END,
    'warehouse_item', iid::text, before, public.wh_item_json(i), p_reason);
  RETURN jsonb_build_object('id', iid, 'version', i.version);
END $$;

CREATE OR REPLACE FUNCTION wh_item_json(i public.warehouse_items) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('code', i.item_code, 'name_en', i.name, 'name_ar', i.name_ar, 'uom', i.unit, 'category', i.item_group, 'serial_tracked', i.serialised,
    'manufacturer', i.manufacturer, 'contract_qty', i.contract_qty, 'planned_delivery_date', i.planned_delivery_date, 'expiry_date', i.expiry_date, 'unit_cost', i.unit_cost::float8, 'cost_currency', i.cost_currency, 'progress_item_code', i.progress_item_code,
    'code_source', i.code_source, 'is_active', i.is_active, 'version', i.version, 'custom', coalesce(i.custom, '{}'::jsonb),
    'need_rules', coalesce((SELECT jsonb_agg(jsonb_build_object('need_unit', n.need_unit, 'quantity', n.quantity, 'status', n.status, 'quantity_rule', n.quantity_rule, 'applies_when', n.applies_when) ORDER BY n.sort_order, n.id)
                            FROM public.warehouse_item_need_rules n WHERE n.item_id = i.id), '[]'::jsonb))
$$;

DO $$
BEGIN
  ALTER FUNCTION admin_save_warehouse_item(uuid, jsonb, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION wh_item_json(public.warehouse_items) OWNER TO pmis_definer;
END $$;
