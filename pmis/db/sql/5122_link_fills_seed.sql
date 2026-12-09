-- 5122_link_fills_seed (C3-01): the link fills (0772) shipped with an empty table, so the engine had nothing to run. This migration seeds the delivery and invoice rules, all OFF
-- (is_active = false): the owner turns each on in Settings > Registers > Fill linked records on approval. Nothing fires until then.
-- Mirror: apps/api/prisma/migrations/5122_link_fills_seed/migration.sql (byte-identical). Additive and idempotent: a second run changes nothing.
--
-- 1. Three new Procurement fields on the order, filled by the documents that prove them: latest_invoice_no (text), latest_invoice_date (date), delivered_date (date).
--    Typed values always win (a rule only fills an EMPTY field), they can be typed by hand like any field.
-- 2. Three rules, inactive:
--      invoices.procurement_record_id: invoice_no -> latest_invoice_no, invoice_date -> latest_invoice_date
--      warehouse.procurement_order_id: doc_date -> delivered_date
-- Limit that stays (by design of 0772, unchanged here): the trigger fills only an order still in `entry`; an approved order is never written. Filling an approved order would need
-- a new version and is a separate decision.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'procurement', v.code, v.label_en, v.label_ar, v.field_type, false, false, false, NULL::jsonb, false, 'Delivery and invoice', v.sort_order, NULL
  FROM (VALUES
    ('latest_invoice_no',   'Latest invoice No.',   'رقم آخر فاتورة',   'text', 910),
    ('latest_invoice_date', 'Latest invoice date',  'تاريخ آخر فاتورة', 'date', 920),
    ('delivered_date',      'Delivered date',       'تاريخ التسليم',    'date', 930)
  ) AS v(code, label_en, label_ar, field_type, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'procurement')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_link_fills (register_key, link_field, target_field, source_field, sort_order, is_active)
SELECT v.register_key, v.link_field, v.target_field, v.source_field, v.sort_order, false
  FROM (VALUES
    ('invoices',  'procurement_record_id', 'latest_invoice_no',   'invoice_no',   10),
    ('invoices',  'procurement_record_id', 'latest_invoice_date', 'invoice_date', 20),
    ('warehouse', 'procurement_order_id',  'delivered_date',      'doc_date',     30)
  ) AS v(register_key, link_field, target_field, source_field, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = v.register_key AND l.field_code = v.link_field AND l.target_register = 'procurement')
   AND EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.source_field)
   AND EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = 'procurement' AND f.code = v.target_field)
ON CONFLICT (register_key, link_field, target_field) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
