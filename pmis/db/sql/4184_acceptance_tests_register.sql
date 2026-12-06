-- 4184_acceptance_tests_register: the Acceptance Tests register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4184_acceptance_tests_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AcceptanceTestKind', 'Acceptance test kind', 'نوع اختبار القبول', false, 'pending', false, 'The kind of acceptance test (AH-71-C).'),
  ('AcceptanceResult', 'Acceptance result', 'نتيجة القبول', false, 'pending', false, 'The result of an acceptance test (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AcceptanceTestKind', 'FAT', 'Factory acceptance test', 'اختبار قبول المصنع', 10),
  ('AcceptanceTestKind', 'SAT', 'Site acceptance test', 'اختبار قبول الموقع', 20),
  ('AcceptanceTestKind', 'Inspection', 'Inspection', 'تفتيش', 30),
  ('AcceptanceTestKind', 'Witness', 'Witness test', 'اختبار بحضور شاهد', 40),
  ('AcceptanceResult', 'Pass', 'Pass', 'ناجح', 10),
  ('AcceptanceResult', 'Fail', 'Fail', 'راسب', 20),
  ('AcceptanceResult', 'Conditional', 'Conditional pass', 'نجاح مشروط', 30),
  ('AcceptanceResult', 'Retest', 'Re-test required', 'إعادة اختبار مطلوبة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('acceptance_tests', 'Acceptance Tests', 'اختبارات القبول', 'acceptance_tests', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 223)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('acceptance_tests', 'test_no', 'Test No.', 'رقم الاختبار', 'text', true, false, false, NULL, true, 'Test', 10, NULL),
  ('acceptance_tests', 'test_date', 'Test Date', 'تاريخ الاختبار', 'date', true, true, false, NULL, true, 'Test', 20, NULL),
  ('acceptance_tests', 'test_kind', 'Test Kind', 'نوع الاختبار', 'list_code', true, false, false, NULL, true, 'Test', 30, 'AcceptanceTestKind'),
  ('acceptance_tests', 'tested_item', 'Tested Item', 'البند المختبر', 'text', false, false, false, NULL, true, 'Test', 40, NULL),
  ('acceptance_tests', 'tested_by', 'Tested By', 'أجرى الاختبار', 'text', false, false, false, NULL, false, 'Test', 50, NULL),
  ('acceptance_tests', 'witness', 'Witness', 'الشاهد', 'text', false, false, false, NULL, false, 'Test', 60, NULL),
  ('acceptance_tests', 'result', 'Result', 'النتيجة', 'list_code', true, false, false, NULL, true, 'Result', 70, 'AcceptanceResult'),
  ('acceptance_tests', 'result_date', 'Result Date', 'تاريخ النتيجة', 'date', false, true, false, NULL, false, 'Result', 80, NULL),
  ('acceptance_tests', 'certificate_ref', 'Certificate Ref.', 'مرجع الشهادة', 'text', false, false, false, NULL, false, 'Result', 90, NULL),
  ('acceptance_tests', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 100, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('acceptance_tests', 'Test', 'الاختبار', 10),
    ('acceptance_tests', 'Result', 'النتيجة', 20),
    ('acceptance_tests', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-ACCEPTANCE-TESTS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","test_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'acceptance_tests'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('acceptance_tests', 'registers', 45, '4184')
ON CONFLICT (key) DO NOTHING;

-- Declared link (1087 wrote this row but it never landed: the target register did not exist when 1087 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged: deliverables.acceptance_record_id
-- points at this register; the field itself already exists (1087:22). enforce = false, like the older links;
-- switch the check on in Settings after the orphan check. A row is written only when the field and the target exist.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('deliverables', 'acceptance_record_id', 'acceptance_tests', NULL::text, false, ARRAY['result']::text[], false, 1340)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''acceptance_tests'', ''registers'', ''project'', 304, ''Acceptance Tests'', ''اختبارات القبول'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''acceptance_tests''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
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

-- Matrix cells (G-C1: a new register seeds its holders; it is not left B10-only). Two levels like every register
-- (019/0035): L1 entry (matrix cell level 1) and L2 approve (matrix cell level 3; level-2 cells retired). The middle
-- cell (level 2) is seeded empty and stays unused, the post-0035 shape of the older rows: the Matrix test reads it as
-- unused. Default holders by role code, editable in the Matrix screen; nothing existing is overwritten.
DO $seed$
DECLARE r record; cid uuid; ids uuid[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('acceptance_tests', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('acceptance_tests', 2, ARRAY[]::text[]),
    ('acceptance_tests', 3, ARRAY['CW_TL', 'TE_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
