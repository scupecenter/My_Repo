-- 1082_contractor_links: links for deliverables, tools_equipment, daily_plan and risks (LS-1 item 1, contract 0.15.1082). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/1082_contractor_links.sql (kept identical to prisma/migrations/1082_contractor_links/migration.sql).
--
-- Registers with a missing contractor now point to the contractor company record; tools point to a warehouse record; risks point to the meeting that raised them.
-- Each link is an optional field that holds the id of a record of another register, declared once in `register_links` (0409), same site, enforce = false:
-- the generic picker, the Related records panel (both sides), the orphan report and the filters come with it. Switch the check on in Settings after the orphan check.
-- The field goes into the last section of its register, after the last field.
--   deliverables.contractor_id -> contractors (company)
--   tools_equipment.contractor_id -> contractors (company)
--   tools_equipment.warehouse_record_id -> warehouse
--   daily_plan.contractor_id -> contractors (company)
--   risks.contractor_id -> contractors (company)
--   risks.meeting_id -> meetings
-- A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('deliverables', 'contractor_id', 'Contractor (optional)', 'المقاول (اختياري)'),
  ('tools_equipment', 'contractor_id', 'Contractor (optional)', 'المقاول (اختياري)'),
  ('tools_equipment', 'warehouse_record_id', 'Warehouse record (optional)', 'سجل المستودع (اختياري)'),
  ('daily_plan', 'contractor_id', 'Contractor (optional)', 'المقاول (اختياري)'),
  ('risks', 'contractor_id', 'Contractor (optional)', 'المقاول (اختياري)'),
  ('risks', 'meeting_id', 'Meeting (optional)', 'الاجتماع (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('deliverables', 'contractor_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1260),
  ('tools_equipment', 'contractor_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1270),
  ('tools_equipment', 'warehouse_record_id', 'warehouse', NULL::text, false, ARRAY['doc_no', 'txn_status']::text[], false, 1280),
  ('daily_plan', 'contractor_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1290),
  ('risks', 'contractor_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1300),
  ('risks', 'meeting_id', 'meetings', NULL::text, false, ARRAY['title', 'meeting_type']::text[], false, 1310)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();
