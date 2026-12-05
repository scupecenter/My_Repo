-- 4225_warehouse_movement_lines
-- A-all-2: warehouse line items live outside register_fields (wh_movement_lines,
-- 0026:147-169), so the warehouse register's lines are not first-class fields.
-- Moving the store into register_records.data was rejected: wh_create_movement
-- (0026:352) validates lines more strictly than the generic model (item
-- exists/active, no duplicates, qty format/positivity/whole-units for pcs/set,
-- qty_approved >= qty and issue-only, condition Good/Faulty/Damaged
-- return-only, serials DQ19 count/uniqueness/stock state, stock availability),
-- and the store drives stock postings, reservations, serials and quarantine.
-- Instead: document + wire. The lines become a derived child_list field on the
-- warehouse register (the display model), and reg_data_for injects the live
-- lines on read, so the register list, the drawer, templates and exports all
-- see them. The write path stays wh_create_movement: a derived field is
-- refused by reg_clean_data, so nobody can type lines through the register form.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue, is_system, system_reason)
VALUES
  ('warehouse', 'movement_lines', 'Movement Lines', 'بنود الحركة', 'child_list', false, false, true,
   '{"max_rows": 500, "columns": [{"code": "item_code", "label_en": "Item", "label_ar": "الصنف", "type": "text", "required": true}, {"code": "qty", "label_en": "Qty", "label_ar": "الكمية", "type": "number", "required": true}, {"code": "qty_approved", "label_en": "Qty Approved", "label_ar": "الكمية المعتمدة", "type": "number"}, {"code": "condition", "label_en": "Condition", "label_ar": "الحالة", "type": "list_code", "list_catalogue": "Condition"}, {"code": "serials", "label_en": "Serials", "label_ar": "الأرقام التسلسلية", "type": "text"}]}'::jsonb,
   true, 'Lines', 70, NULL, true, 'Filled by the system (a derived column).')
ON CONFLICT (register_key, code) DO NOTHING;

-- Wire the read: reg_data_for (0076) is the shared read-time resolver (the
-- generic register read, templates and the filter catalogue all call it), so
-- one change wires the lines everywhere. The item is carried as its CODE,
-- matching the established warehouse_item display convention (the item code;
-- the server keeps the item's id), so no web or API change is needed: the
-- standard child_list rendering shows the code as text. Serials are carried
-- comma-joined; an empty serials list reads as an empty string.
-- Patch in place (same pattern as 0956): fail loudly if the anchor is gone,
-- so a silent no-op is impossible.
DO $$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.reg_data_for(uuid, text, text, uuid, jsonb)'::regprocedure);
  IF position(E'  END IF;\n  RETURN out;' IN src) = 0 THEN
    RAISE EXCEPTION '4225: reg_data_for warehouse anchor not found';
  END IF;
  src := replace(src, E'  END IF;\n  RETURN out;', $patch$  ELSIF p_key = 'warehouse' THEN
    out := p_data || jsonb_build_object('movement_lines',
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
          'id', l.id::text,
          'item_code', w.item_code,
          'qty', l.qty,
          'qty_approved', l.qty_approved,
          'condition', l.condition,
          'serials', coalesce(array_to_string(l.serials, ', '), '')
        ) ORDER BY l.sort_order), '[]'::jsonb)
       FROM public.wh_movement_lines l
       JOIN public.wh_movements m ON m.id = l.movement_id
       JOIN public.warehouse_items w ON w.id = l.item_id
       WHERE m.entity_id = p_entity));
  END IF;
  RETURN out;$patch$);
  EXECUTE src;
END $$;

SELECT tpl_sync_all();
