-- Warehouse P1 fields, header level (records review 2026-12-05, docs/plans/2026-12-05-warehouse-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4139_warehouse_p1_fields/migration.sql (byte-identical).
-- Total value and currency, the store location, the people (storekeeper, receiver), the supplier as a contractors link, the delivery/return note file.
SELECT set_config('app.region_ids', '*', true);

-- Closed lists as Settings catalogues (every list field reads a catalogue: field-types.test.ts).
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('Currency', 'Currency', 'العملة', false, 'confirmed', false, 'ISO currency of an amount (LYD, USD, EUR); editable in Settings.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('Currency', 'LYD', 'LYD', 'دينار ليبي', 10),
  ('Currency', 'USD', 'USD', 'دولار أمريكي', 20),
  ('Currency', 'EUR', 'EUR', 'يورو', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warehouse', 'store_location',   'Store / Location',       'المخزن / الموقع',     'text',   false, false, false, NULL, false, 'Header',      15, NULL),
  ('warehouse', 'storekeeper',      'Storekeeper',            'أمين المخزن',         'user',   false, false, false, NULL, false, 'Header',      25, NULL),
  ('warehouse', 'receiver',         'Received By',            'المستلم',             'user',   false, false, false, NULL, false, 'Header',      26, NULL),
  ('warehouse', 'total_value',      'Total Value',            'القيمة الإجمالية',    'number', false, false, false, NULL, false, 'Header',      35, NULL),
  ('warehouse', 'currency',         'Currency',               'العملة',              'list',   false, false, false, NULL, false, 'Header', 36, 'Currency'),
  ('warehouse', 'supplier_party',   'Supplier',               'المورد',              'text',   false, false, false, NULL, false, 'Procurement', 78, NULL),
  ('warehouse', 'delivery_note_file', 'Delivery / Return Note', 'سند التسليم / الإرجاع', 'file', false, false, false, NULL, false, 'Header',      55, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- The supplier as a link to the contractors register (a company); a hint, not enforced.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'warehouse', 'supplier_party', 'contractors', 'company', false, ARRAY['contractor_name', 'contract_ref'], false, 1390
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'warehouse')
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
