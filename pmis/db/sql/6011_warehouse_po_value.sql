-- 6011 (spec: docs/plans/specs/k2b-company-status-orders.md): a warehouse record that names a purchase order shows the order value beside it, read only.
-- Additive only: two derived register fields and two derive rules appended to the derive.rules setting (the engine reads any named data field of the
-- linked record, so no engine change). No table, permission, role, grant or default change.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warehouse', 'procurement_po_value',    'PO value',    'قيمة أمر الشراء',  'number', false, false, true, NULL, true, 'Procurement', 74, NULL),
  ('warehouse', 'procurement_po_currency', 'PO currency', 'عملة أمر الشراء', 'text',   false, false, true, NULL, true, 'Procurement', 76, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

UPDATE settings
SET value = jsonb_set(
              jsonb_set(value, '{rules}', (value -> 'rules') || '[{"key": "warehouse_procurement_po_value", "enabled": true, "target_register": "warehouse", "output": "procurement_po_value", "source_register": "procurement", "source": "po_value", "link_field": "procurement_order_id", "site_fallback": false}, {"key": "warehouse_procurement_po_currency", "enabled": true, "target_register": "warehouse", "output": "procurement_po_currency", "source_register": "procurement", "source": "po_currency", "link_field": "procurement_order_id", "site_fallback": false}]'::jsonb),
              '{version}', to_jsonb((value ->> 'version')::int + 1)),
    updated_at = now()
WHERE key = 'derive.rules' AND NOT (value -> 'rules') @> '[{"key": "warehouse_procurement_po_value"}]'::jsonb;
