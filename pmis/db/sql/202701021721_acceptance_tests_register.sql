-- 202701021721_acceptance_tests_register: the Acceptance Test and Commissioning Results register: one row per test of a site, sector or equipment with the measured value against the limits, pass or fail, retest, and the evidence reference.
-- Mirror: db/sql/202701021721_acceptance_tests_register.sql (kept identical).
-- Row G-2 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Follow-ups named on this row: a failed result opens a snag, a pass closes the milestone gate, and the first-time pass rate joins the contractor performance report (G-7 reads the same contractor link). No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AcceptTestType', 'Acceptance test type', 'نوع اختبار القبول', false, 'pending', false, 'What an acceptance or commissioning test measures (G-2).'),
  ('AcceptTestResult', 'Acceptance test result', 'نتيجة اختبار القبول', false, 'pending', false, 'Outcome of an acceptance test (G-2).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AcceptTestType', 'RF', 'RF / coverage', 'تغطية RF', 10),
  ('AcceptTestType', 'VSWR', 'VSWR / return loss', 'VSWR', 20),
  ('AcceptTestType', 'Throughput', 'Throughput', 'معدل نقل البيانات', 30),
  ('AcceptTestType', 'MwLink', 'Microwave link', 'وصلة ميكروويف', 40),
  ('AcceptTestType', 'PowerDc', 'Power / DC', 'الطاقة / DC', 50),
  ('AcceptTestType', 'Earthing', 'Earthing resistance', 'مقاومة التأريض', 60),
  ('AcceptTestType', 'Other', 'Other', 'أخرى', 70),
  ('AcceptTestResult', 'Pass', 'Pass', 'ناجح', 10),
  ('AcceptTestResult', 'Fail', 'Fail', 'فاشل', 20),
  ('AcceptTestResult', 'Retest', 'To retest', 'إعادة اختبار', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('acceptance_tests', 'Acceptance Tests & Commissioning', 'اختبارات القبول والتشغيل', 'acceptance_tests', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 216)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('acceptance_tests', 'test_no', 'Test No.', 'رقم الاختبار', 'text', true, false, false, NULL, true, 'Test', 10, NULL),
  ('acceptance_tests', 'test_type', 'Test Type', 'نوع الاختبار', 'list_code', true, false, false, NULL, true, 'Test', 20, 'AcceptTestType'),
  ('acceptance_tests', 'test_date', 'Test Date', 'تاريخ الاختبار', 'date', true, false, false, NULL, true, 'Test', 30, NULL),
  ('acceptance_tests', 'sector', 'Sector / Equipment', 'القطاع / المعدة', 'text', false, false, false, NULL, true, 'Test', 40, NULL),
  ('acceptance_tests', 'equipment_serial', 'Equipment Serial', 'الرقم التسلسلي', 'text', false, false, false, NULL, false, 'Test', 50, NULL),
  ('acceptance_tests', 'measured_value', 'Measured Value', 'القيمة المقاسة', 'number', false, false, false, NULL, true, 'Result', 60, NULL),
  ('acceptance_tests', 'limit_min', 'Limit Min', 'الحد الأدنى', 'number', false, false, false, NULL, false, 'Result', 70, NULL),
  ('acceptance_tests', 'limit_max', 'Limit Max', 'الحد الأعلى', 'number', false, false, false, NULL, false, 'Result', 80, NULL),
  ('acceptance_tests', 'result', 'Result', 'النتيجة', 'list_code', true, false, false, NULL, true, 'Result', 90, 'AcceptTestResult'),
  ('acceptance_tests', 'retest_of_id', 'Retest Of', 'إعادة اختبار لـ', 'text', false, false, false, NULL, false, 'Result', 100, NULL),
  ('acceptance_tests', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 110, NULL),
  ('acceptance_tests', 'as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('acceptance_tests', 'snag_record_id', 'Snag / Quality Record', 'سجل العيب / الجودة', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('acceptance_tests', 'evidence_ref', 'Evidence Reference', 'مرجع الدليل', 'text', false, false, false, NULL, false, 'Evidence', 140, NULL),
  ('acceptance_tests', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 150, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('acceptance_tests', 'Test', 'الاختبار', 10),
    ('acceptance_tests', 'Result', 'النتيجة', 20),
    ('acceptance_tests', 'Links', 'الروابط', 30),
    ('acceptance_tests', 'Evidence', 'الدليل', 40),
    ('acceptance_tests', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-ACCEPTANCE-TESTS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "test_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'acceptance_tests'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('acceptance_tests', 'registers', 38, '1131')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('acceptance_tests', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('acceptance_tests', 'as_built_record_id', 'as_built', NULL, true, ARRAY['code', 'name'], false, 501),
  ('acceptance_tests', 'snag_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 502),
  ('acceptance_tests', 'retest_of_id', 'acceptance_tests', NULL, true, ARRAY['test_no', 'test_type'], false, 503)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''acceptance_tests'', ''registers'', ''project'', 297, ''Acceptance Tests & Commissioning'', ''اختبارات القبول والتشغيل'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''acceptance_tests''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''acceptance_tests''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''acceptance_tests''');
  END IF;
END $$;
