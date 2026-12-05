-- Procurement P1 fields (records review 2026-12-05, docs/plans/2026-12-05-procurement-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/8009_procurement_p1_fields/migration.sql (byte-identical).
-- Money (value, currency, VAT, payment terms), supplier as a contractors-register link, expected delivery date, the PR/PO document,
-- order_status is already the Settings list ProcStatus (056; pending and open: recorded wording keeps saving until the owner fixes the values).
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

-- order_status is already catalogue-backed: 056 linked it to ProcStatus (pending, open, the old Master values). Nothing to seed or convert here.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('procurement', 'supplier_party',         'Supplier / Vendor',      'المورد',                'text',   false, false, false, NULL, false, 'Request',  25, NULL),
  ('procurement', 'pr_value',               'PR Value',               'قيمة طلب الشراء',       'number', false, false, false, NULL, false, 'Order', 52, NULL),
  ('procurement', 'currency',               'Currency',               'العملة',                'list',   false, false, false, NULL, false, 'Order', 53, 'Currency'),
  ('procurement', 'vat_amount',             'VAT / Tax Amount',       'قيمة الضريبة',          'number', false, false, false, NULL, false, 'Order', 54, NULL),
  ('procurement', 'payment_terms',          'Payment Terms',          'شروط الدفع',            'text',   false, false, false, NULL, false, 'Order', 55, NULL),
  ('procurement', 'expected_delivery_date', 'Expected Delivery Date', 'تاريخ التسليم المتوقع', 'date',   false, false, false, NULL, true,  'Order', 56, NULL),
  ('procurement', 'po_file',                'PR / PO Document',       'مستند طلب الشراء',      'file',   false, false, false, NULL, false, 'Order', 57, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- The supplier as a link to the contractors register (a company), shown as its name and contract reference; a hint, not enforced.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'procurement', 'supplier_party', 'contractors', 'company', false, ARRAY['contractor_name', 'contract_ref'], false, 1370
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'procurement')
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
