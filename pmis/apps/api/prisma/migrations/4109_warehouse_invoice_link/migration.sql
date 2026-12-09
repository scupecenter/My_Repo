-- 4109 (R-3 5a): the receipt points at its invoice in the Invoices register. The receipt names the
-- supplier invoice by typed text (invoice_no); a declared link on that text field cannot resolve because
-- the link mechanism matches record ids, so the receipt gets an optional invoice_record_id with a declared
-- link to invoices (enforce off, as every declared link until the operational switch-on). The typed
-- invoice_no stays as it is. Additive and idempotent. No new table, no grant, no permission or role change.
-- Mirror: db/sql/4109_warehouse_invoice_link.sql is kept identical to
-- prisma/migrations/4109_warehouse_invoice_link/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, v.required, v.is_actual, v.derived, v.options, v.in_list, v.section, v.sort_order, v.list_catalogue
  FROM (VALUES
    ('warehouse', 'invoice_record_id', 'Invoice (Invoices register)', 'الفاتورة (سجل الفواتير)', 'text', false, false, false, NULL::jsonb, false, 'Shipment', 83, NULL)
  ) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
 WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.register_key, v.field_code, v.target_register, NULL, v.same_site, v.label_fields, false, v.sort_order
  FROM (VALUES
    ('warehouse', 'invoice_record_id', 'invoices', false, ARRAY['invoice_no', 'supplier'], 83)
  ) AS v(register_key, field_code, target_register, same_site, label_fields, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
   AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = v.register_key AND l.field_code = v.field_code);
