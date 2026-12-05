-- Procurement P1 fields (records review 2026-12-05, docs/plans/2026-12-05-procurement-p1-fields.md). Additive data seeds; no table, no contract path.
-- Mirror: apps/api/prisma/migrations/4134_procurement_p1_fields/migration.sql (byte-identical).
-- Money (value, currency, VAT, payment terms), supplier as a contractors-register link, expected delivery date, the PR/PO document,
-- and order_status becomes the Settings list OrderStatus (pending and open: recorded wording keeps saving until the owner fixes the values).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('OrderStatus', 'Order status', 'حالة الطلب', false, 'pending', true, 'Procurement order status (records review P1); open until the owner fixes the values in Settings (Q95).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('OrderStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('OrderStatus', 'Submitted', 'Submitted', 'مُقدّم', 20),
  ('OrderStatus', 'Approved', 'Approved', 'معتمد', 30),
  ('OrderStatus', 'Ordered', 'Ordered', 'مطلوب', 40),
  ('OrderStatus', 'Delivered', 'Delivered', 'مُسلّم', 50),
  ('OrderStatus', 'Closed', 'Closed', 'مغلق', 60),
  ('OrderStatus', 'Cancelled', 'Cancelled', 'ملغي', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('procurement', 'supplier_party',         'Supplier / Vendor',      'المورد',                'text',   false, false, false, NULL, false, 'Request',  25, NULL),
  ('procurement', 'pr_value',               'PR Value',               'قيمة طلب الشراء',       'number', false, false, false, NULL, false, 'Order', 52, NULL),
  ('procurement', 'currency',               'Currency',               'العملة',                'list',   false, false, false, '["LYD", "USD", "EUR"]'::jsonb, false, 'Order', 53, NULL),
  ('procurement', 'vat_amount',             'VAT / Tax Amount',       'قيمة الضريبة',          'number', false, false, false, NULL, false, 'Order', 54, NULL),
  ('procurement', 'payment_terms',          'Payment Terms',          'شروط الدفع',            'text',   false, false, false, NULL, false, 'Order', 55, NULL),
  ('procurement', 'expected_delivery_date', 'Expected Delivery Date', 'تاريخ التسليم المتوقع', 'date',   false, false, false, NULL, true,  'Order', 56, NULL),
  ('procurement', 'po_file',                'PR / PO Document',       'مستند طلب الشراء',      'file',   false, false, false, NULL, false, 'Order', 57, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

-- order_status: free text (list with NULL options) becomes the Settings list OrderStatus. Recorded values stay valid: the catalogue is open.
UPDATE register_fields
   SET field_type = 'list_code', list_catalogue = 'OrderStatus', options = NULL
 WHERE register_key = 'procurement' AND code = 'order_status';

-- The supplier as a link to the contractors register (a company), shown as its name and contract reference; a hint, not enforced.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'procurement', 'supplier_party', 'contractors', 'company', false, ARRAY['contractor_name', 'contract_ref'], false, 1370
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'procurement')
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
