-- 1054_po_value (contract 0.15.1059): the Procurement register gets the value of the order, the committed cost of the budget topic.
-- Mirror: apps/api/prisma/migrations/1054_po_value/migration.sql (kept byte-identical).
-- Additive only: two optional register fields. The same codes as the spec of company status orders (po_value, po_currency), so the later migration of that
-- spec finds them and does nothing. No grant, permission or threshold change.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('procurement', 'po_value',    'Order value',    'قيمة الأمر', 'number',    false, false, false, NULL, false, 'Order', 66, NULL),
  ('procurement', 'po_currency', 'Order currency', 'عملة الأمر', 'list_code', false, false, false, NULL, false, 'Order', 67, 'Currency')
ON CONFLICT (register_key, code) DO NOTHING;
