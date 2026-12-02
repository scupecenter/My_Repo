-- 3280_invoice_match_fields: the receipt match fields of an invoice (I1; contract 0.15.3280).
-- Mirror: db/sql/3280_invoice_match_fields.sql (kept identical to prisma/migrations/3280_invoice_match_fields/migration.sql).
--
-- Three DERIVED fields of the Invoices register (the 0889 pattern: the API adds them on read, they are never typed and never
-- stored; register validation refuses them with field_read_only):
--   receipt_total_qty / receipt_total_value: the posted receipts (PL / OPEN) of the invoice's order, the documents the 0320
--     order reader lists, narrowed to receipts; the value prices the received lines at the order's Contract Quantities unit
--     prices.
--   match_state: matched / over_billed / under_received, the order's invoiced total against the received value within the
--     finance-hub tolerance (finance_hub.match_tolerance_pct). The same comparison the invoice match panel shows.
-- A part the caller may not view (warehouse, contract_boq) leaves its field absent; an invoice without an order carries none
-- of them. No table, policy, role or permission key. Additive and idempotent: a second run changes nothing.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('invoices', 'receipt_total_qty',   'Received quantity (order)',   'الكمية المستلمة (الطلب)',     'number', false, false, true, NULL::jsonb, false, 'Receipt match', 140, NULL),
  ('invoices', 'receipt_total_value', 'Received value (order, LYD)', 'قيمة المستلم (الطلب، دينار)', 'number', false, false, true, NULL::jsonb, false, 'Receipt match', 141, NULL),
  ('invoices', 'match_state',         'Receipt match',               'مطابقة الاستلام',             'text',   false, false, true, NULL::jsonb, false, 'Receipt match', 142, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT 'invoices', 'Receipt match', 'مطابقة الاستلام', 50
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'invoices')
  AND NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = 'invoices' AND s.name_en = 'Receipt match');

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
