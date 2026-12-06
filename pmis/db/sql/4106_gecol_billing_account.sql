-- 4106 (R-3 3a): the GECOL billing account (customer) number on the GECOL register. Every GECOL invoice
-- references it; only the meter number was tracked before. Additive and idempotent. No new table, no
-- grant, no permission or role change.
-- Mirror: db/sql/4106_gecol_billing_account.sql is kept identical to
-- prisma/migrations/4106_gecol_billing_account/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, v.required, v.is_actual, v.derived, v.options, v.in_list, v.section, v.sort_order, v.list_catalogue
  FROM (VALUES
    ('gecol', 'billing_account_no', 'Billing Account No.', 'رقم حساب الفوترة', 'text', false, false, false, NULL::jsonb, true, 'Meter and power-on', 125, NULL)
  ) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
 WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);
