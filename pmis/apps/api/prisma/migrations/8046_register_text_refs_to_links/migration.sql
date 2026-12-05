-- 8046_register_text_refs_to_links: records review 2026-12-05 section 1.3, REC-REGISTERS-4-8-FIELDS (b). Additive data seeds; no table, no grant, no permission change, nothing deleted.
-- Mirror: apps/api/prisma/migrations/8046_register_text_refs_to_links/migration.sql (byte-identical). SAFE TO REPEAT.
--
-- Three references the review found as plain text become optional declared links (the generic picker, both Related records panels, the orphan report and the filters come with them),
-- check off like the older links (Settings > Register links switches it on after the orphan check):
--   incidents.corrective_issue_id    -> issues     (the corrective action or issue record of an incident), same site
--   dismantle.warehouse_record_id    -> warehouse  (the receipt of the recovered items), same site
--   acquisition.landlord_company_id  -> contractors company (the landlord when it is a company; the free text owner_landlord stays for individuals)
-- Each field goes into the last section of its register, after the last field. A row is written only when its register exists.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('incidents', 'corrective_issue_id', 'Corrective action issue (optional)', 'مشكلة الإجراء التصحيحي (اختياري)'),
  ('dismantle', 'warehouse_record_id', 'Warehouse receipt of recovered items (optional)', 'إيصال المخزن للمواد المستردة (اختياري)'),
  ('acquisition', 'landlord_company_id', 'Landlord company (optional)', 'شركة المالك (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('incidents', 'corrective_issue_id', 'issues', NULL::text, true, ARRAY['pending_issue', 'issue_status']::text[], false, 1350),
  ('dismantle', 'warehouse_record_id', 'warehouse', NULL::text, true, ARRAY['doc_no', 'txn_status']::text[], false, 1360),
  ('acquisition', 'landlord_company_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1370)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('register_text_refs_to_links_applied', 'workflow', NULL, jsonb_build_object('links', 3, 'fields', ARRAY['corrective_issue_id', 'warehouse_record_id', 'landlord_company_id']),
        'Records review 1.3 (migration 8046): incident to issue, dismantle to warehouse, acquisition landlord company as declared links.');
