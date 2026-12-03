-- 4532_hse_indicators_register: the HSE leading indicators register: scheduled safety walks, observation cards (unsafe act or condition), toolbox-talk attendance and actions, linked to sites, contractors, permits, incidents and NCR.
-- Mirror: db/sql/4532_hse_indicators_register.sql (kept identical).
-- Row GR-3 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Extends Permits & HSE and Incidents (lagging) by link, standing rule decGRR. Follow-ups named on this row: the indicators (observations per site, open actions, days without injury) as a derived endpoint and a dashboard card; a scheduled walk calendar. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('HseEntryKind', 'HSE entry kind', 'نوع سجل السلامة', false, 'pending', false, 'Kind of leading-indicator row (GR-3).'),
  ('HseObservation', 'HSE observation category', 'فئة الملاحظة', false, 'pending', false, 'Observation category (GR-3).'),
  ('HseActionStatus', 'HSE action status', 'حالة إجراء السلامة', false, 'pending', false, 'Status of an action raised by an HSE entry (GR-3).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('HseEntryKind', 'SafetyWalk', 'Safety walk', 'جولة سلامة', 10),
  ('HseEntryKind', 'Observation', 'Observation card', 'بطاقة ملاحظة', 20),
  ('HseEntryKind', 'ToolboxTalk', 'Toolbox talk', 'اجتماع سلامة', 30),
  ('HseObservation', 'UnsafeAct', 'Unsafe act', 'سلوك غير آمن', 10),
  ('HseObservation', 'UnsafeCondition', 'Unsafe condition', 'وضع غير آمن', 20),
  ('HseObservation', 'GoodPractice', 'Good practice', 'ممارسة جيدة', 30),
  ('HseObservation', 'NearMiss', 'Near miss', 'حادث وشيك', 40),
  ('HseActionStatus', 'None', 'No action', 'لا إجراء', 10),
  ('HseActionStatus', 'Open', 'Open', 'مفتوح', 20),
  ('HseActionStatus', 'Done', 'Done', 'منفذ', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('hse_indicators', 'HSE Leading Indicators', 'مؤشرات السلامة الاستباقية', 'hse_indicators', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 221)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('hse_indicators', 'entry_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Entry', 10, 'HseEntryKind'),
  ('hse_indicators', 'entry_date', 'Date', 'التاريخ', 'date', true, false, false, NULL, true, 'Entry', 20, NULL),
  ('hse_indicators', 'observer', 'Observer / Lead', 'المراقب', 'user', false, false, false, NULL, true, 'Entry', 30, NULL),
  ('hse_indicators', 'observation_cat', 'Observation Category', 'فئة الملاحظة', 'list_code', false, false, false, NULL, true, 'Entry', 40, 'HseObservation'),
  ('hse_indicators', 'description', 'Description', 'الوصف', 'text', false, false, false, NULL, false, 'Entry', 50, NULL),
  ('hse_indicators', 'attendees', 'Attendees', 'عدد الحضور', 'number', false, false, false, NULL, false, 'Entry', 60, NULL),
  ('hse_indicators', 'action_status', 'Action Status', 'حالة الإجراء', 'list_code', false, false, false, NULL, true, 'Action', 70, 'HseActionStatus'),
  ('hse_indicators', 'action_due', 'Action Due', 'موعد الإجراء', 'date', false, false, false, NULL, true, 'Action', 80, NULL),
  ('hse_indicators', 'action_text', 'Action', 'الإجراء', 'text', false, false, false, NULL, false, 'Action', 90, NULL),
  ('hse_indicators', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 100, NULL),
  ('hse_indicators', 'permit_record_id', 'Permit', 'التصريح', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('hse_indicators', 'incident_record_id', 'Incident', 'الحادث', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('hse_indicators', 'ncr_record_id', 'NCR', 'عدم المطابقة', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('hse_indicators', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 140, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('hse_indicators', 'Entry', 'السجل', 10),
    ('hse_indicators', 'Action', 'الإجراء', 20),
    ('hse_indicators', 'Links', 'الروابط', 30),
    ('hse_indicators', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-HSE-INDICATORS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "entry_kind", "entry_date"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'hse_indicators'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('hse_indicators', 'registers', 43, '4532')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('hse_indicators', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('hse_indicators', 'permit_record_id', 'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 501),
  ('hse_indicators', 'incident_record_id', 'incidents', NULL, true, ARRAY['code', 'title'], false, 502),
  ('hse_indicators', 'ncr_record_id', 'ncr_capa', NULL, true, ARRAY['ncr_no', 'source'], false, 503)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''hse_indicators'', ''registers'', ''project'', 302, ''HSE Leading Indicators'', ''مؤشرات السلامة الاستباقية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''hse_indicators''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''hse_indicators''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''hse_indicators''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,hse_indicators}', '{"field": "action_due", "lead_days": [3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'hse_indicators');
