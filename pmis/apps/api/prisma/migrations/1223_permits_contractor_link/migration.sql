-- 1223_permits_contractor_link: the Permits & HSE register points to the contractor company record (the last unlinked
-- enabled register; the link-declaration step of the links batch). Additive; no table, no grant, no permission change;
-- nothing is deleted. Mirror: db/sql/1223_permits_contractor_link.sql (kept byte-identical).
--
-- Same mechanism as 1082: an optional text field that holds the id of a record of another register, declared once in
-- `register_links` (0409), so it gets the generic picker, the Related records panel (both sides), the orphan report and
-- the filters without new code. A permit to work is issued to the company that does the work, the same rule 1082 applied
-- to deliverables, tools_equipment, daily_plan and risks. Contractor links are not same-site (the 22:27 decision), and
-- enforce stays off: switch the check on in Settings after the orphan check (register_link_orphans()).
--   permits_hse.contractor_id -> contractors (company)
-- The scope rows permits_hse_acq / permits_hse_om hold no records of their own (scope_of permits_hse, enabled = false),
-- so the one declaration on permits_hse covers them. The field goes into the last section of the register, after the
-- last field. A row is written only when both registers exist, and every statement is idempotent.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('permits_hse', 'contractor_id', 'Contractor (optional)', 'المقاول (اختياري)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('permits_hse', 'contractor_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1350)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
