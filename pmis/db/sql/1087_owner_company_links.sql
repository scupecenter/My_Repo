-- 1087_owner_company_links: links for RF design site owner, acquisition owner and deliverable acceptance (LS-1 item 1, contract 0.15.1087). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/1087_owner_company_links.sql (kept identical to prisma/migrations/1087_owner_company_links/migration.sql).
--
-- Free-text owner fields get a company link next to them, and a deliverable can point to its acceptance test. The old text fields stay as they are.
-- Each link is an optional field that holds the id of a record of another register, declared once in `register_links` (0409), same site, enforce = false:
-- the generic picker, the Related records panel (both sides), the orphan report and the filters come with it. Switch the check on in Settings after the orphan check.
-- The field goes into the last section of its register, after the last field.
--   rf_design.site_owner_company_id -> contractors (company)
--   acquisition.owner_company_id -> contractors (company)
--   deliverables.acceptance_record_id -> acceptance_tests
--   risks.risk_owner_user (user), risks.affected_site_list (multi_site)
-- A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('rf_design', 'site_owner_company_id', 'Site owner company (optional)', 'شركة مالك الموقع (اختياري)'),
  ('acquisition', 'owner_company_id', 'Owner / landlord company (optional)', 'شركة المالك (اختياري)'),
  ('deliverables', 'acceptance_record_id', 'Acceptance test (optional)', 'اختبار القبول (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('rf_design', 'site_owner_company_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1320),
  ('acquisition', 'owner_company_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1330),
  ('deliverables', 'acceptance_record_id', 'acceptance_tests', NULL::text, false, ARRAY['result']::text[], false, 1340)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- Typed fields next to the old text ones (the old fields stay, nothing is changed or deleted):
-- risks.risk_owner_user is a user picker, risks.affected_site_list is a multi-site picker.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.ft, false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('risks', 'risk_owner_user', 'Risk owner (user)', 'مالك الخطر (مستخدم)', 'user'),
  ('risks', 'affected_site_list', 'Affected sites (picker)', 'المواقع المتأثرة (اختيار)', 'multi_site')
) v(register_key, code, label_en, label_ar, ft)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT tpl_sync_all();
