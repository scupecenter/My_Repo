-- 0889_order_invoiced_total (L10, contract 0.15.889): the invoiced total of an order. The Procurement register gets one read-only field, invoiced_total (number, label "Invoiced total (LYD)").
-- It is DERIVED: the API adds it on read, the sum of the amounts of the approved, current, not cancelled invoices that name the order (Invoices field procurement_record_id); nothing is
-- stored and nothing can be typed. It is added only for a caller who already has Invoices view, and only over the invoices of the regions that view covers; for anyone else the
-- field is absent. No permission, grant or default changes. Mirror: db/sql/889_order_invoiced_total.sql (identical to this file).
-- Additive and idempotent: a second run changes nothing.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'procurement', 'invoiced_total', 'Invoiced total (LYD)', 'إجمالي الفواتير (دينار)', 'number', false, false, true, NULL::jsonb, false, 'Order', 900, NULL
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'procurement')
ON CONFLICT (register_key, code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
