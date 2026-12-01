-- 1585_acceptance_contract_line: item 24 (Instinct as tech lead, approved by Ahmed through main 2026-12-01 19:40). Links an acceptance test to its contract line. A contract line is a record of the Contract Quantities register (contract_boq, 1130).
--   * register_fields: acceptance_tests.contract_boq_record_id (a record picker, not required, in the Links section). Data only, no column, no table.
--   * register_links: acceptance_tests.contract_boq_record_id -> contract_boq (enforce false, like the older links; same_site false because the contract lines are global).
--   * The contractor of the line fills the test's empty contractor field when the test is saved (API, registers.service.ts, reg_save_record: audited, versioned, never over a typed value).
-- Stacked on PR #967 (the acceptance_tests register, migrations 1130/1131 of that branch): it is skipped when that register is not installed. No grant, no trigger, no permission change.
-- Mirror: apps/api/prisma/migrations/1585_acceptance_contract_line/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'acceptance_tests', 'contract_boq_record_id', 'Contract Line', 'بند العقد', 'text', false, false, false, NULL, false, 'Links', 125, NULL
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'acceptance_tests')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('acceptance_tests', 'contract_boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 504)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;
