-- 8110_rfi: Requests for Information (RFI) register. Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/8110_rfi.sql (kept identical to prisma/migrations/8110_rfi/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('RfiStatus', 'RFI status', 'حالة طلب الاستيضاح', false, 'pending', false, 'RFI status list for rfi (Settings > Dropdown lists).'),
  ('RfiDiscipline', 'RFI discipline', 'تخصص طلب الاستيضاح', false, 'pending', false, 'RFI discipline list for rfi (Settings > Dropdown lists).'),
  ('RfiPriority', 'RFI priority', 'أولوية طلب الاستيضاح', false, 'pending', false, 'RFI priority list for rfi (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('RfiStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('RfiStatus', 'Submitted', 'Submitted', 'مُقدَّم', 20),
  ('RfiStatus', 'Answered', 'Answered', 'مُجاب', 30),
  ('RfiStatus', 'Closed', 'Closed', 'مغلق', 40),
  ('RfiStatus', 'Void', 'Void', 'ملغى', 50),
  ('RfiDiscipline', 'Civil', 'Civil works', 'أعمال مدنية', 10),
  ('RfiDiscipline', 'Telecom', 'Telecom', 'اتصالات', 20),
  ('RfiDiscipline', 'Power', 'Power', 'كهرباء وطاقة', 30),
  ('RfiDiscipline', 'Fiber', 'Fiber optics', 'ألياف بصرية', 40),
  ('RfiDiscipline', 'HSE', 'HSE', 'سلامة وصحة وبيئة', 50),
  ('RfiDiscipline', 'Other', 'Other', 'أخرى', 60),
  ('RfiPriority', 'Normal', 'Normal', 'عادية', 10),
  ('RfiPriority', 'High', 'High', 'عالية', 20),
  ('RfiPriority', 'Urgent', 'Urgent', 'عاجلة', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('rfi', 'Requests for Information (RFI)', 'طلبات الاستيضاح', 'rfi', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8110)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('rfi', 'rfi_no', 'RFI No.', 'رقم الطلب', 'text', true, false, false, NULL, true, 'Request', 10, NULL),
  ('rfi', 'subject', 'Subject', 'الموضوع', 'text', true, false, false, NULL, true, 'Request', 20, NULL),
  ('rfi', 'discipline', 'Discipline', 'التخصص', 'list_code', true, false, false, NULL, true, 'Request', 30, 'RfiDiscipline'),
  ('rfi', 'priority', 'Priority', 'الأولوية', 'list_code', true, false, false, NULL, true, 'Request', 40, 'RfiPriority'),
  ('rfi', 'spec_ref', 'Spec / Drawing Ref.', 'مرجع المواصفة / المخطط', 'text', false, false, false, NULL, true, 'Request', 50, NULL),
  ('rfi', 'question', 'Question', 'السؤال', 'text', true, false, false, NULL, false, 'Request', 60, NULL),
  ('rfi', 'submitted_date', 'Submitted Date', 'تاريخ التقديم', 'date', true, false, false, NULL, true, 'Request', 70, NULL),
  ('rfi', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Response', 80, 'RfiStatus'),
  ('rfi', 'response_due_date', 'Response Due Date', 'تاريخ استحقاق الرد', 'date', false, false, false, NULL, true, 'Response', 90, NULL),
  ('rfi', 'answer', 'Answer', 'الرد', 'text', false, false, false, NULL, false, 'Response', 100, NULL),
  ('rfi', 'answered_date', 'Answered Date', 'تاريخ الرد', 'date', false, false, false, NULL, false, 'Response', 110, NULL),
  ('rfi', 'answered_by', 'Answered By', 'الجهة المجيبة', 'text', false, false, false, NULL, false, 'Response', 120, NULL),
  ('rfi', 'contractor_record_id', 'Raised By (contractor)', 'مقدم الطلب (المقاول)', 'text', false, false, false, NULL, true, 'Links', 130, NULL),
  ('rfi', 'quality_record_id', 'Related Quality Record', 'سجل الجودة المرتبط', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('rfi', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 150, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('rfi', 'Request', 'الطلب', 10),
    ('rfi', 'Response', 'الرد', 20),
    ('rfi', 'Links', 'الروابط', 30),
    ('rfi', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-RFI', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["rfi_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'rfi'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('rfi', 'registers', 8110, '8110')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('rfi', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('rfi', 'quality_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 501)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''rfi'', ''registers'', ''project'', 8110, ''Requests for Information (RFI)'', ''طلبات الاستيضاح'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''rfi''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''rfi''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''rfi''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,rfi}', '{"field": "response_due_date", "lead_days": [7, 3, 1, 0]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'rfi');
