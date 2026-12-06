-- 8262_site_daily_log_register: the Site Daily Log register (FT2-08): what happened on a site today: weather, people and equipment on site, work done, work planned next, delays and safety notes.
-- Mirror: db/sql/8262_site_daily_log_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening); the Matrix row is empty in the seed.
-- Rollout: Applies to: a new site register (site_daily_log) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links. Does not apply: no workflow, no dashboard card, no automation and no existing register changes. Off by default for everyone until the admin gives the module out.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('DailyLogWeather', 'Daily log weather', 'الطقس في اليومية', false, 'pending', false, 'Daily log weather (FT2-08).'),
  ('DailyLogDelay', 'Daily log delay reason', 'سبب التأخير في اليومية', false, 'pending', false, 'Daily log delay reason (FT2-08).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('DailyLogWeather', 'Clear', 'Clear', 'صحو', 10),
  ('DailyLogWeather', 'Cloudy', 'Cloudy', 'غائم', 20),
  ('DailyLogWeather', 'Rain', 'Rain', 'مطر', 30),
  ('DailyLogWeather', 'Wind', 'High wind', 'رياح قوية', 40),
  ('DailyLogWeather', 'Dust', 'Dust / sandstorm', 'غبار / عاصفة رملية', 50),
  ('DailyLogWeather', 'Heat', 'Extreme heat', 'حرارة شديدة', 60),
  ('DailyLogDelay', 'None', 'No delay', 'لا تأخير', 10),
  ('DailyLogDelay', 'Weather', 'Weather', 'الطقس', 20),
  ('DailyLogDelay', 'Access', 'Site access', 'الوصول للموقع', 30),
  ('DailyLogDelay', 'Material', 'Material', 'المواد', 40),
  ('DailyLogDelay', 'Manpower', 'Manpower', 'العمالة', 50),
  ('DailyLogDelay', 'Permit', 'Permit', 'التصريح', 60),
  ('DailyLogDelay', 'Design', 'Design / approval', 'التصميم / الاعتماد', 70),
  ('DailyLogDelay', 'Other', 'Other', 'أخرى', 80)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_daily_log', 'Site Daily Log', 'يومية الموقع', 'site_daily_log', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 223)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_daily_log', 'log_date', 'Log Date', 'تاريخ اليومية', 'date', true, false, false, NULL, true, 'Day', 10, NULL),
  ('site_daily_log', 'weather', 'Weather', 'الطقس', 'list_code', false, false, false, NULL, true, 'Day', 20, 'DailyLogWeather'),
  ('site_daily_log', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Day', 30, NULL),
  ('site_daily_log', 'workers_count', 'Workers on Site', 'عدد العمال', 'number', false, false, false, NULL, true, 'People', 40, NULL),
  ('site_daily_log', 'supervisors_count', 'Supervisors on Site', 'عدد المشرفين', 'number', false, false, false, NULL, false, 'People', 50, NULL),
  ('site_daily_log', 'equipment_on_site', 'Equipment on Site', 'المعدات في الموقع', 'text', false, false, false, NULL, false, 'People', 60, NULL),
  ('site_daily_log', 'work_done', 'Work Done', 'العمل المنجز', 'text', true, false, false, NULL, true, 'Work', 70, NULL),
  ('site_daily_log', 'work_planned', 'Work Planned Next', 'العمل المخطط التالي', 'text', false, false, false, NULL, false, 'Work', 80, NULL),
  ('site_daily_log', 'delay_reason', 'Delay Reason', 'سبب التأخير', 'list_code', false, false, false, NULL, true, 'Work', 90, 'DailyLogDelay'),
  ('site_daily_log', 'delay_hours', 'Delay Hours', 'ساعات التأخير', 'number', false, false, false, NULL, false, 'Work', 100, NULL),
  ('site_daily_log', 'safety_note', 'Safety Note', 'ملاحظة السلامة', 'text', false, false, false, NULL, false, 'Safety', 110, NULL),
  ('site_daily_log', 'visitors', 'Visitors', 'الزوار', 'text', false, false, false, NULL, false, 'Safety', 120, NULL),
  ('site_daily_log', 'issue_record_id', 'Issue', 'المشكلة', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('site_daily_log', 'incident_record_id', 'Incident', 'الحادث', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('site_daily_log', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 150, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_daily_log', 'Day', 'اليوم', 10),
    ('site_daily_log', 'People', 'العمالة والمعدات', 20),
    ('site_daily_log', 'Work', 'العمل', 30),
    ('site_daily_log', 'Safety', 'السلامة', 40),
    ('site_daily_log', 'Links', 'الروابط', 50),
    ('site_daily_log', 'Remark', 'ملاحظة', 60)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-DAILY-LOG', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","log_date"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_daily_log'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_daily_log', 'registers', 43, '8262')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false, like the older links; switched on in Settings > Register links after the orphan check). A row is written only when the target register exists.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_daily_log', 'contractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 2990),
  ('site_daily_log', 'issue_record_id', 'issues', NULL::text, true, ARRAY['issue_no', 'issue_category']::text[], false, 2991),
  ('site_daily_log', 'incident_record_id', 'incidents', NULL::text, true, ARRAY['incident_date', 'incident_type']::text[], false, 2992)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''site_daily_log'', ''registers'', ''project'', 299, ''Site Daily Log'', ''يومية الموقع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_daily_log''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_daily_log''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_daily_log''');
  END IF;
END $$;
