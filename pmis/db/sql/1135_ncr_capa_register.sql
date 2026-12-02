-- 1135_ncr_capa_register: the NCR / CAPA register: a formal non-conformance with root cause, owner, due date, closure verification and a recurrence flag, linked to quality, incidents, the contractor and lessons learned.
-- Mirror: db/sql/1134_ncr_capa_register.sql (kept identical).
-- Row GR-2 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends existing registers by link (standing rule decGRR): Quality, Incidents, Contractors and Lessons Learned are linked; the older registers keep their own fields (the free-text corrective action of incidents stays and is not removed). Follow-ups named on this row: NCR counts in the contractor assessment, and closing an NCR proposes a Lessons Learned entry. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('NcrSource', 'NCR source', 'مصدر عدم المطابقة', false, 'pending', false, 'Where a non-conformance was found (GR-2).'),
  ('NcrRootCause', 'NCR root cause', 'السبب الجذري', false, 'pending', false, 'Root cause class (GR-2).'),
  ('NcrStatus', 'NCR status', 'حالة عدم المطابقة', false, 'pending', false, 'State of a non-conformance (GR-2).'),
  ('NcrRepeat', 'NCR repeat flag', 'علامة التكرار', false, 'pending', false, 'Whether the same non-conformance happened before (GR-2).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('NcrSource', 'Inspection', 'Inspection / QC', 'فحص الجودة', 10),
  ('NcrSource', 'Snag', 'Snag', 'عيب', 20),
  ('NcrSource', 'Incident', 'Incident', 'حادث', 30),
  ('NcrSource', 'Audit', 'Audit', 'تدقيق', 40),
  ('NcrSource', 'Other', 'Other', 'أخرى', 50),
  ('NcrRootCause', 'Workmanship', 'Workmanship', 'جودة التنفيذ', 10),
  ('NcrRootCause', 'Material', 'Material', 'المواد', 20),
  ('NcrRootCause', 'Design', 'Design', 'التصميم', 30),
  ('NcrRootCause', 'Procedure', 'Procedure', 'الإجراء', 40),
  ('NcrRootCause', 'Training', 'Training', 'التدريب', 50),
  ('NcrRootCause', 'Other', 'Other', 'أخرى', 60),
  ('NcrStatus', 'Open', 'Open', 'مفتوح', 10),
  ('NcrStatus', 'ActionPlanned', 'Action planned', 'الإجراء مخطط', 20),
  ('NcrStatus', 'Implemented', 'Implemented', 'منفذ', 30),
  ('NcrStatus', 'Verified', 'Verified closed', 'مغلق بعد التحقق', 40),
  ('NcrStatus', 'Rejected', 'Rejected', 'مرفوض', 50),
  ('NcrRepeat', 'No', 'No', 'لا', 10),
  ('NcrRepeat', 'Yes', 'Yes, repeat', 'نعم، متكرر', 20)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('ncr_capa', 'NCR / CAPA', 'عدم المطابقة والإجراء التصحيحي', 'ncr_capa', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 220)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('ncr_capa', 'ncr_no', 'NCR No.', 'رقم عدم المطابقة', 'text', true, false, false, NULL, true, 'NCR', 10, NULL),
  ('ncr_capa', 'source', 'Source', 'المصدر', 'list_code', true, false, false, NULL, true, 'NCR', 20, 'NcrSource'),
  ('ncr_capa', 'description', 'Description', 'الوصف', 'text', true, false, false, NULL, false, 'NCR', 30, NULL),
  ('ncr_capa', 'root_cause', 'Root Cause', 'السبب الجذري', 'list_code', false, false, false, NULL, true, 'Analysis', 40, 'NcrRootCause'),
  ('ncr_capa', 'root_cause_note', 'Root Cause Note', 'ملاحظة السبب', 'text', false, false, false, NULL, false, 'Analysis', 50, NULL),
  ('ncr_capa', 'owner', 'Owner', 'المسؤول', 'user', false, false, false, NULL, true, 'Action', 60, NULL),
  ('ncr_capa', 'due_date', 'Due Date', 'الموعد', 'date', false, false, false, NULL, true, 'Action', 70, NULL),
  ('ncr_capa', 'corrective_action', 'Corrective / Preventive Action', 'الإجراء التصحيحي والوقائي', 'text', false, false, false, NULL, false, 'Action', 80, NULL),
  ('ncr_capa', 'ncr_status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Closure', 90, 'NcrStatus'),
  ('ncr_capa', 'verified_date', 'Verified On', 'تاريخ التحقق', 'date', false, false, false, NULL, false, 'Closure', 100, NULL),
  ('ncr_capa', 'repeat_flag', 'Repeat', 'تكرار', 'list_code', false, false, false, NULL, true, 'Closure', 110, 'NcrRepeat'),
  ('ncr_capa', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 120, NULL),
  ('ncr_capa', 'quality_record_id', 'Quality Record', 'سجل الجودة', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('ncr_capa', 'incident_record_id', 'Incident', 'الحادث', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('ncr_capa', 'lesson_record_id', 'Lesson Learned', 'الدرس المستفاد', 'text', false, false, false, NULL, false, 'Links', 150, NULL),
  ('ncr_capa', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 160, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('ncr_capa', 'NCR', 'عدم المطابقة', 10),
    ('ncr_capa', 'Analysis', 'التحليل', 20),
    ('ncr_capa', 'Action', 'الإجراء', 30),
    ('ncr_capa', 'Closure', 'الإغلاق', 40),
    ('ncr_capa', 'Links', 'الروابط', 50),
    ('ncr_capa', 'Remark', 'ملاحظة', 60)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-NCR-CAPA', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "ncr_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'ncr_capa'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('ncr_capa', 'registers', 42, '1135')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('ncr_capa', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('ncr_capa', 'quality_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 501),
  ('ncr_capa', 'incident_record_id', 'incidents', NULL, true, ARRAY['code', 'title'], false, 502),
  ('ncr_capa', 'lesson_record_id', 'lessons_learned', NULL, false, ARRAY['title', 'category'], false, 503)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''ncr_capa'', ''registers'', ''project'', 301, ''NCR / CAPA'', ''عدم المطابقة والإجراء التصحيحي'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''ncr_capa''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''ncr_capa''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''ncr_capa''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,ncr_capa}', '{"field": "due_date", "lead_days": [7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'ncr_capa');
