-- 1142_site_daily_reports_register: the Site Daily Report register: actuals per site and day (crew, work done, actual progress, weather, delay reason, materials received) with links to the task, issue and contractor.
-- Mirror: db/sql/1141_site_daily_reports_register.sql (kept identical).
-- Row GR-1 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends the Daily Plan (planned) with actuals by link, standing rule decGRR; the Daily Plan itself is unchanged. Follow-ups named on this row: planned versus actual comparison on the dashboard and in the Report Center, and photo slots on the report. Weather and delay reasons are Settings lists. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('DailyWeather', 'Site weather', 'طقس الموقع', false, 'pending', false, 'Weather on the site that day (GR-1).'),
  ('DailyDelayReason', 'Delay reason', 'سبب التأخير', false, 'pending', false, 'Why planned work was not done (GR-1).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DailyWeather', 'Clear', 'Clear', 'صافٍ', 10),
  ('DailyWeather', 'Windy', 'Windy', 'رياح', 20),
  ('DailyWeather', 'Rain', 'Rain', 'مطر', 30),
  ('DailyWeather', 'Dust', 'Dust / sandstorm', 'غبار', 40),
  ('DailyWeather', 'Hot', 'Extreme heat', 'حرارة شديدة', 50),
  ('DailyDelayReason', 'None', 'No delay', 'لا تأخير', 10),
  ('DailyDelayReason', 'Weather', 'Weather', 'الطقس', 20),
  ('DailyDelayReason', 'Material', 'Material', 'المواد', 30),
  ('DailyDelayReason', 'Access', 'Access', 'الوصول', 40),
  ('DailyDelayReason', 'Manpower', 'Manpower', 'العمالة', 50),
  ('DailyDelayReason', 'Permit', 'Permit', 'التصريح', 60),
  ('DailyDelayReason', 'Power', 'Power / GECOL', 'الكهرباء', 70),
  ('DailyDelayReason', 'Other', 'Other', 'أخرى', 80)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_daily_reports', 'Site Daily Report', 'التقرير اليومي للموقع', 'site_daily_reports', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 226)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_daily_reports', 'report_date', 'Report Date', 'تاريخ التقرير', 'date', true, false, false, NULL, true, 'Report', 10, NULL),
  ('site_daily_reports', 'prepared_by', 'Prepared By', 'أعدّه', 'user', false, false, false, NULL, true, 'Report', 20, NULL),
  ('site_daily_reports', 'crew_count', 'Crew On Site', 'عدد الطاقم', 'number', false, false, false, NULL, true, 'Report', 30, NULL),
  ('site_daily_reports', 'work_done', 'Work Done', 'العمل المنجز', 'text', true, false, false, NULL, false, 'Work', 40, NULL),
  ('site_daily_reports', 'actual_progress', 'Actual Progress (%)', 'التقدم الفعلي (%)', 'number', false, true, false, NULL, true, 'Work', 50, NULL),
  ('site_daily_reports', 'task_code', 'Task Code', 'رمز المهمة', 'text', false, false, false, NULL, true, 'Work', 60, NULL),
  ('site_daily_reports', 'weather', 'Weather', 'الطقس', 'list_code', false, false, false, NULL, true, 'Conditions', 70, 'DailyWeather'),
  ('site_daily_reports', 'delay_reason', 'Delay Reason', 'سبب التأخير', 'list_code', false, false, false, NULL, true, 'Conditions', 80, 'DailyDelayReason'),
  ('site_daily_reports', 'delay_note', 'Delay Note', 'ملاحظة التأخير', 'text', false, false, false, NULL, false, 'Conditions', 90, NULL),
  ('site_daily_reports', 'materials_received', 'Materials Received', 'المواد المستلمة', 'text', false, false, false, NULL, false, 'Materials', 100, NULL),
  ('site_daily_reports', 'issue_record_id', 'Issue', 'المشكلة', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('site_daily_reports', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 120, NULL),
  ('site_daily_reports', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_daily_reports', 'Report', 'التقرير', 10),
    ('site_daily_reports', 'Work', 'العمل', 20),
    ('site_daily_reports', 'Conditions', 'الظروف', 30),
    ('site_daily_reports', 'Materials', 'المواد', 40),
    ('site_daily_reports', 'Links', 'الروابط', 50),
    ('site_daily_reports', 'Remark', 'ملاحظة', 60)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-DAILY-REPORTS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "report_date"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_daily_reports'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_daily_reports', 'registers', 48, '1142')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_daily_reports', 'issue_record_id', 'issues', NULL, true, ARRAY['code', 'title'], false, 500),
  ('site_daily_reports', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 501)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''site_daily_reports'', ''registers'', ''project'', 307, ''Site Daily Report'', ''التقرير اليومي للموقع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_daily_reports''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_daily_reports''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_daily_reports''');
  END IF;
END $$;
