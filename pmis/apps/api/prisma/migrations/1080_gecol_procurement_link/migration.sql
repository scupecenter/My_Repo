-- 1080_gecol_procurement_link: GECOL gets a declared link to the procurement order (LS-1 item 1, step 1). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/1080_gecol_procurement_link.sql (kept identical to prisma/migrations/1080_gecol_procurement_link/migration.sql).
--
-- GECOL rows type the PR number and the contractor by hand. Both already exist on the procurement order. This adds the link field (the id of the procurement record),
-- declared once in `register_links` (0409) so it gets the generic picker, the Related records panel (both sides), the orphan report and the filters without new code.
-- Optional, declared with enforce = false: switch the check on in Settings after the orphan check (register_link_orphans()).
-- The auto-fill of pr_no and contractor from the order uses the existing link fill rules (Settings, links); no new mechanism here, and the typed fields stay as they are.
--   gecol.procurement_record_id -> procurement   the procurement order the GECOL row belongs to
-- A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('gecol', 'procurement_record_id', 'Procurement order (optional)', 'أمر الشراء (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Request', 35)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('gecol', 'procurement_record_id', 'procurement', NULL::text, false, ARRAY['po_wo_no', 'pr_no']::text[], false, 1200)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
