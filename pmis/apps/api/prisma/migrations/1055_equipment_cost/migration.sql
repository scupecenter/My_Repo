-- 1055_equipment_cost (contract 0.15.1060): the purchase cost of a tool or equipment item, and the link from an invoice to the item it paid for.
-- Mirror: apps/api/prisma/migrations/1055_equipment_cost/migration.sql (kept byte-identical).
-- Additive only, idempotent, no grant, permission or threshold change:
--   * tools_equipment: purchase_cost (number), purchase_currency (list Currency), purchase_date (date), all optional.
--   * invoices: equipment_id (text), declared once in register_links so it gets the generic picker, the Related records panel on both sides, the orphan report
--     and the filters (as 0596). Not tied to a site (an item moves), enforce = false.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.* FROM (VALUES
  ('tools_equipment', 'purchase_cost',     'Purchase cost',     'تكلفة الشراء',   'number',    false, false, false, NULL::jsonb, false, 'Purchase', 140, NULL::text),
  ('tools_equipment', 'purchase_currency', 'Purchase currency', 'عملة الشراء',    'list_code', false, false, false, NULL::jsonb, false, 'Purchase', 141, 'Currency'),
  ('tools_equipment', 'purchase_date',     'Purchase date',     'تاريخ الشراء',   'date',      false, false, false, NULL::jsonb, false, 'Purchase', 142, NULL::text),
  ('invoices',        'equipment_id',      'Equipment (optional)', 'المعدة (اختياري)', 'text',  false, false, false, NULL::jsonb, false, 'Invoice',  75,  NULL::text)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('invoices', 'equipment_id', 'tools_equipment', NULL::text, false, ARRAY['equipment_no', 'name']::text[], false, 1160)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
