-- 4103 (R-3 14a/14b): the incident names the responsible contractor (declared link to the Contractors
-- register) and carries the authority-reportable flag and notification date (standard HSE practice).
-- Additive only: three optional fields and one declared link (enforce off, as every declared link until the
-- operational switch-on). No new table, no grant, no permission or role change. Idempotent.
-- Mirror: db/sql/4103_incidents_contractor_reportable.sql is kept identical to
-- prisma/migrations/4103_incidents_contractor_reportable/migration.sql.

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, v.required, v.is_actual, v.derived, v.options, v.in_list, v.section, v.sort_order, v.list_catalogue
  FROM (VALUES
    ('incidents', 'reportable',              'Authority-reportable', 'بلاغ للجهة',              'yes_no', false, false, false, NULL::jsonb, false, 'Incident', 36,  NULL),
    ('incidents', 'authority_notified_date', 'Authority notified on', 'تاريخ إبلاغ الجهة',       'date',   false, true,  false, NULL::jsonb, false, 'Incident', 37,  NULL),
    ('incidents', 'contractor_record_id',    'Contractor',           'المقاول',                 'text',   false, false, false, NULL::jsonb, false, 'Links',    110, NULL)
  ) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
 WHERE NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.code);

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES ('incidents', 'Links', 'الروابط', 110)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.register_key, v.field_code, v.target_register, NULL, v.same_site, v.label_fields, false, v.sort_order
  FROM (VALUES
    ('incidents', 'contractor_record_id', 'contractors', false, ARRAY['contractor_name', 'contract_ref'], 110)
  ) AS v(register_key, field_code, target_register, same_site, label_fields, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
   AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = v.register_key AND l.field_code = v.field_code);
