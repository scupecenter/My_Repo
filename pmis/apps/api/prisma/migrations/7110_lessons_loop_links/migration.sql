-- 7110_lessons_loop_links: the first part of the Lessons loop (GR-10): a lesson can be linked to a risk and to the contractor, and "applied to a template / a checklist" become choices of the
-- existing LessonAppliedTo list. Additive and safe to repeat. No table, no route, no grant, no permission or visibility change; nothing is deleted.
-- Mirror: db/sql/7110_lessons_loop_links.sql (kept identical).
--
-- Reuses what is there: the register link catalogue (register_links, 0409; Settings > Register links) for the new risk link, so it gets the generic picker, the Related
-- records panel (both sides), the orphan report and the filters with no new code, declared with enforce = false (switch the check on in Settings after the orphan check);
-- and the list framework (list_values, Settings > Lists) for the two new "applied to" choices (the list is open: another value can still be typed).
--   lessons_learned.risk_entity_id -> risks   the risk a lesson relates to (optional, any site: a risk is not tied to one site)
--   lessons_learned.ncr_record_id  -> ncr_capa the NCR a lesson comes from (optional). 1155 declared this link but the field never existed, so it did nothing; the field is added
--                                              here, and the field and the link only where the ncr_capa register is installed (1135), so this is a no-op until it is
--   lessons_learned.contractor_record_id -> contractors (company) the contractor a lesson relates to (optional), declared like the contractor links of 1082
--                                              (company record, label contractor_name + contract_ref); the field and the link only where the contractors register is installed
--   LessonAppliedTo += Template, Checklist     "applied to the template" / "applied to the checklist"
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.* FROM (VALUES
  ('lessons_learned', 'risk_entity_id', 'Risk (optional)', 'المخاطرة (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Lesson', 47),
  ('lessons_learned', 'ncr_record_id', 'NCR (optional)', 'عدم المطابقة (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Lesson', 48),
  ('lessons_learned', 'contractor_record_id', 'Contractor (optional)', 'المقاول (اختياري)', 'text', false, false, false, NULL::jsonb, false, 'Lesson', 49)
) v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND (v.code <> 'ncr_record_id' OR EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'ncr_capa'))
  AND (v.code <> 'contractor_record_id' OR EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'contractors'))
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('lessons_learned', 'risk_entity_id', 'risks', NULL::text, false, ARRAY['risk_id', 'risk_statement']::text[], false, 1150),
  ('lessons_learned', 'ncr_record_id', 'ncr_capa', NULL::text, false, ARRAY['ncr_no', 'source']::text[], false, 541),
  ('lessons_learned', 'contractor_record_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 1160)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order)
SELECT v.* FROM (VALUES
  ('LessonAppliedTo', 'Template', 'Template', 'القالب', 70),
  ('LessonAppliedTo', 'Checklist', 'Checklist', 'قائمة التحقق', 80)
) v(catalogue_code, code, label_en, label_ar, sort_order)
WHERE EXISTS (SELECT 1 FROM list_catalogues c WHERE c.code = v.catalogue_code)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- the upload / download templates read the register fields
SELECT tpl_sync_all();
