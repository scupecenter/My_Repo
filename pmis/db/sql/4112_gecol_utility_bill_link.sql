-- 4112_gecol_utility_bill_link (R-3 3b): a recurring electricity bill can now be marked and linked in Invoices.
-- Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/4112_gecol_utility_bill_link.sql (kept identical to prisma/migrations/4112_gecol_utility_bill_link/migration.sql).
--
-- GECOL bills arrive every month against the site's billing account, but an invoice could not say "this is a GECOL power bill"
-- or point at the GECOL register row. This adds the InvoiceKind value UtilityGECOL and an optional link field
-- invoices.gecol_record_id -> gecol, declared once in `register_links` (0409) so it gets the generic picker, the
-- Related records panel (both sides), the orphan report and the filters without new code.
-- Optional, declared with enforce = false: switch the check on in Settings after the orphan check (register_link_orphans()).
--   invoices.gecol_record_id -> gecol   the GECOL account row the bill belongs to (same site)
-- A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('InvoiceKind', 'UtilityGECOL', 'Utility - GECOL', 'فاتورة كهرباء - الجيكول', 35)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('invoices', 'gecol_record_id', 'GECOL account (optional)', 'حساب الجيكول (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Invoice', 45)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('invoices', 'gecol_record_id', 'gecol', NULL::text, true, ARRAY['meter_no']::text[], false, 90)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
