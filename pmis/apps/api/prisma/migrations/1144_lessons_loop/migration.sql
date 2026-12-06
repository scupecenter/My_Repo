-- 1144_lessons_loop: Lessons Learned gains links to risks, NCR and the contractor, an applied-to-template status list and a reviewer.
-- Mirror: db/sql/1144_lessons_loop.sql (kept identical).
-- Row GR-10 of the build list. Additive only; no permission or security logic changes, no grant seeded.
-- Rollout (decRC-1): Applies to: Lessons Learned only (extends the existing register, standing rule decGRR; no field is removed or renamed). The NCR link is declared only when the NCR register (GR-2, #971) is installed; follow-up migration 1155 declares it if this merges first. NOT applied here, named follow-ups: showing similar lessons when a phase starts for a site of the same type or contractor, and NCR closure proposing a lesson (needs the NCR register). Categories and reviewers stay in Settings.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LessonApplied', 'Lesson applied status', 'حالة تطبيق الدرس', false, 'pending', false, 'Whether a lesson was applied to the template or checklist (GR-10).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LessonApplied', 'NotApplied', 'Not applied', 'غير مطبّق', 10),
  ('LessonApplied', 'Applied', 'Applied to template / checklist', 'طُبّق على القالب أو القائمة', 20),
  ('LessonApplied', 'NotNeeded', 'Not needed', 'غير مطلوب', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- Lessons Learned: link to risks and NCR, the applied-to-template status, and the reviewer (additive fields of the existing register).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('lessons_learned', 'risk_record_id',  'Risk',                'المخاطرة',        'text',      false, false, false, NULL, false, 'Follow-up', 900, NULL),
  ('lessons_learned', 'ncr_record_id',   'NCR',                 'عدم المطابقة',    'text',      false, false, false, NULL, false, 'Follow-up', 910, NULL),
  ('lessons_learned', 'applied_status',  'Applied Status',      'حالة التطبيق',    'list_code', false, false, false, NULL, true,  'Follow-up', 920, 'LessonApplied'),
  ('lessons_learned', 'reviewer',        'Reviewer',            'المراجع',         'user',      false, false, false, NULL, false, 'Follow-up', 930, NULL),
  ('lessons_learned', 'contractor_record_id', 'Contractor',     'المقاول',         'text',      false, false, false, NULL, false, 'Follow-up', 940, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('lessons_learned', 'risk_record_id', 'risks', NULL, false, ARRAY['code', 'title'], false, 540),
  ('lessons_learned', 'ncr_record_id', 'ncr_capa', NULL, false, ARRAY['ncr_no', 'source'], false, 541),
  ('lessons_learned', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 542)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;
