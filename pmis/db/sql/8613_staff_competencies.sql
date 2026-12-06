-- 8613_staff_competencies (FT2-13): competencies (كفاءات), a register of who holds which skill or certificate, at what level, assessed when and valid until when.
-- Mirror: apps/api/prisma/migrations/8613_staff_competencies/migration.sql (kept identical).
--
--   1. Lists CompetencyType (tower climbing, working at height, electrical safety, first aid, fibre splicing, RF survey, driving, other) and CompetencyLevel
--      (Settings > Dropdown lists: add, rename, reorder, hide; the codes never change).
--   2. register_definitions row staff_competencies (not site-scoped, several records, two levels like every register), its fields, sections (with Arabic names)
--      and template TPL-STAFF-COMPETENCIES (match keys employee number + competency). The holder is a user or, for contractor staff without an account, a name.
--      It has its own permission module competencies (catalogue key in apps/api/src/permissions/catalogue.ts, OPERATIONAL actions),
--      separate from contractors. No grant or Matrix row is added: View and the other actions are granted in the profile editor.
--   3. The expiry date feeds the expiry radar (0360): 60, 30 and 7 days, when the setting has no entry for the register.
--   4. The Settings data reset: one resettable part patched in place (idempotent).
--   5. A side-menu entry in the Registers group (nav_item_catalogue, ord 45; hideable and movable in Settings > Navigation).
-- No new table, endpoint or grant. Existing registers and data are untouched; a row seeded by an earlier draft of this migration
-- under module contractors is moved to competencies below (register and template), idempotently.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('CompetencyType',  'Competency type',  'نوع الكفاءة',   false, 'pending', false, 'The skill or certificate a Competencies record is about (FT2-13).'),
  ('CompetencyLevel', 'Competency level', 'مستوى الكفاءة', false, 'pending', false, 'How well the holder has shown the competency (FT2-13).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('CompetencyType',  'TowerClimbing',   'Tower climbing',       'تسلق الأبراج',          10),
  ('CompetencyType',  'WorkAtHeight',    'Working at height',    'العمل على المرتفعات',   20),
  ('CompetencyType',  'ElectricalSafety','Electrical safety',    'السلامة الكهربائية',    30),
  ('CompetencyType',  'FirstAid',        'First aid',            'الإسعافات الأولية',     40),
  ('CompetencyType',  'FiberSplicing',   'Fibre splicing',       'لحام الألياف',          50),
  ('CompetencyType',  'RfSurvey',        'RF survey',            'المسح الراديوي',        60),
  ('CompetencyType',  'Driving',         'Driving',              'القيادة',               70),
  ('CompetencyType',  'Other',           'Other',                'أخرى',                  80),
  ('CompetencyLevel', 'Awareness',       'Awareness',            'إلمام',                 10),
  ('CompetencyLevel', 'Practitioner',    'Practitioner',         'ممارس',                 20),
  ('CompetencyLevel', 'Advanced',        'Advanced',             'متقدم',                 30),
  ('CompetencyLevel', 'Trainer',         'Trainer',              'مدرب',                  40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('staff_competencies', 'Competencies', 'الكفاءات', 'competencies', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 230)
ON CONFLICT (register_key) DO NOTHING;

UPDATE register_definitions SET module_key = 'competencies'
 WHERE register_key = 'staff_competencies' AND module_key = 'contractors';

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('staff_competencies', 'employee_no',    'Employee No.',          'الرقم الوظيفي',        'text',      true,  false, false, NULL, true,  'Holder',     10, NULL),
  ('staff_competencies', 'holder_name',    'Holder Name',           'اسم الحامل',           'text',      true,  false, false, NULL, true,  'Holder',     20, NULL),
  ('staff_competencies', 'holder_user',    'User Account',          'حساب المستخدم',        'user',      false, false, false, NULL, false, 'Holder',     30, NULL),
  ('staff_competencies', 'contractor_name','Contractor or Team',    'المقاول أو الفريق',    'text',      false, false, false, NULL, true,  'Holder',     40, NULL),
  ('staff_competencies', 'competency',     'Competency',            'الكفاءة',              'list_code', true,  false, false, NULL, true,  'Competency', 50, 'CompetencyType'),
  ('staff_competencies', 'competency_level','Level',                'المستوى',              'list_code', false, false, false, NULL, true,  'Competency', 60, 'CompetencyLevel'),
  ('staff_competencies', 'assessed_date',  'Assessed On',           'تاريخ التقييم',        'date',      false, true,  false, NULL, false, 'Competency', 70, NULL),
  ('staff_competencies', 'assessor',       'Assessor',              'المقيّم',              'user',      false, false, false, NULL, false, 'Competency', 80, NULL),
  ('staff_competencies', 'training_provider','Training Provider',   'جهة التدريب',          'text',      false, false, false, NULL, false, 'Validity',   90, NULL),
  ('staff_competencies', 'certificate_no', 'Certificate No.',       'رقم الشهادة',          'text',      false, false, false, NULL, false, 'Validity',   100, NULL),
  ('staff_competencies', 'expiry_date',    'Valid Until',           'صالحة حتى',            'date',      false, false, false, NULL, true,  'Validity',   110, NULL),
  ('staff_competencies', 'remark',         'Remark',                'ملاحظات',              'text',      false, false, false, NULL, false, 'Remark',     120, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('staff_competencies', 'Holder', 'الحامل', 10),
    ('staff_competencies', 'Competency', 'الكفاءة', 20),
    ('staff_competencies', 'Validity', 'الصلاحية', 30),
    ('staff_competencies', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-STAFF-COMPETENCIES', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["employee_no","competency"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'staff_competencies'
ON CONFLICT (template_id) DO NOTHING;

UPDATE template_definitions SET module_key = 'competencies'
 WHERE template_id = 'TPL-STAFF-COMPETENCIES' AND module_key = 'contractors';
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('staff_competencies', 'registers', 45, '8613')
ON CONFLICT (key) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''staff_competencies'', ''registers'', ''project'', 306, ''Competencies'', ''الكفاءات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''staff_competencies''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''staff_competencies''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''staff_competencies''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,staff_competencies}', '{"field": "expiry_date", "lead_days": [60, 30, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'staff_competencies');
