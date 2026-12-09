-- 4227_contractor_license_evaluation: AH-02, the contractor register gets the licence and the evaluation link. Mirror: apps/api/prisma/migrations/4227_contractor_license_evaluation/migration.sql
-- (byte-identical). SAFE TO REPEAT. Additive: register fields, one list catalogue with its values, one register link. No table, no grant, no permission change, nothing deleted.
--
-- Row AH-02 (Ahmed 2026-11-26 20:36 and 11-28): "Contractor scope/license/active-status fields (+ evaluation)".
--   scope         : already there (contractors.contract_scopes, contractors.specialization) - not added again.
--   active status : already there (contractors.company_status Active/Suspended/Blacklisted/Inactive, contractors.contract_status) - not added again.
--   licence       : NEW contractors.license_no (text), license_issued (date), license_expiry (date), license_status (list ContractorLicenseStatus).
--                   license_expiry is a date field, so the date_approaching alert rule (0700) offers it in Settings with nothing hard-coded.
--   evaluation    : NEW contractors.evaluation_meeting_id, a declared link to the Meetings record of the evaluation review (same pattern as risks.meeting_id, 1082).
--                   The rating itself stays computed from the data (0180) and is never typed.
-- The values of the list are edited in Settings, Lists; the link check is switched on in Settings, Register links (enforce false here, like the older links).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, description, critical, status, allow_other, is_active)
SELECT 'ContractorLicenseStatus', 'Contractor licence status', 'حالة ترخيص المقاول', 'Values of contractors.license_status (migration 4227).', false, 'pending', false, true
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT 'ContractorLicenseStatus', v.code, v.label_en, v.label_ar, v.ord FROM (VALUES
  ('Valid', 'Valid', 'ساري', 10), ('Expiring', 'Expiring', 'قارب على الانتهاء', 20), ('Expired', 'Expired', 'منتهي', 30),
  ('Suspended', 'Suspended', 'موقوف', 40), ('Not required', 'Not required', 'غير مطلوب', 50)) v(code, label_en, label_ar, ord)
WHERE EXISTS (SELECT 1 FROM list_catalogues c WHERE c.code = 'ContractorLicenseStatus')
  AND NOT EXISTS (SELECT 1 FROM list_values l WHERE l.catalogue_code = 'ContractorLicenseStatus' AND l.code = v.code);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT 'contractors', v.code, v.label_en, v.label_ar, v.field_type, false, false, false, v.options::jsonb, v.in_list, 'Contract', v.sort_order, v.cat
FROM (VALUES
  ('license_no', 'Licence no.', 'رقم الترخيص', 'text', NULL::text, false, 61, NULL::text),
  ('license_issued', 'Licence issued', 'تاريخ إصدار الترخيص', 'date', NULL, false, 62, NULL),
  ('license_expiry', 'Licence expiry', 'تاريخ انتهاء الترخيص', 'date', NULL, true, 63, NULL),
  ('license_status', 'Licence status', 'حالة الترخيص', 'list', '["Valid", "Expiring", "Expired", "Suspended", "Not required"]', true, 64, 'ContractorLicenseStatus'),
  ('evaluation_meeting_id', 'Evaluation meeting (optional)', 'اجتماع التقييم (اختياري)', 'text', NULL, false, 65, NULL)
) v(code, label_en, label_ar, field_type, options, in_list, sort_order, cat)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors')
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT 'contractors', 'evaluation_meeting_id', 'meetings', NULL::text, false, ARRAY['title', 'meeting_type']::text[], false, 1320
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors') AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'meetings')
ON CONFLICT DO NOTHING;

SELECT tpl_sync_all();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('contractor_license_evaluation_applied', 'workflow', NULL, jsonb_build_object('fields', ARRAY['license_no', 'license_issued', 'license_expiry', 'license_status', 'evaluation_meeting_id']),
        'AH-02 (migration 4227): contractor licence fields and the evaluation meeting link; scope and active status already existed.');
