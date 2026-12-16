-- 8263_look_ahead_register: the Look-Ahead Plan register (FT2-09): the next few weeks of work of a site, activity by activity, with the constraint that could stop each one and whether it is ready.
-- Mirror: db/sql/8263_look_ahead_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening); the Matrix row is empty in the seed.
-- Rollout: Applies to: a new site register (look_ahead) with its template, Settings lists, Matrix row, nav entry, data-reset part and declared links. Does not apply: no workflow, no dashboard card, no automation and no existing register changes. Off by default for everyone until the admin gives the module out.
-- Rebase note (2026-12-16, onto current main): register sort_order 224 is still free on main and is kept; the nav ord, data-reset ord and link sort_orders were moved to values beyond those already used on main (nav 44->71, data-reset 300->321) because the original values were taken by registers merged since this branch was cut.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LookAheadHorizon', 'Look-ahead horizon', 'أفق التطلع', false, 'pending', false, 'Look-ahead horizon (FT2-09).'),
  ('LookAheadConstraint', 'Look-ahead constraint', 'قيد التطلع', false, 'pending', false, 'Look-ahead constraint (FT2-09).'),
  ('LookAheadReady', 'Look-ahead readiness', 'جاهزية التطلع', false, 'pending', false, 'Look-ahead readiness (FT2-09).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LookAheadHorizon', '2', '2 weeks', 'أسبوعان', 10),
  ('LookAheadHorizon', '3', '3 weeks', '3 أسابيع', 20),
  ('LookAheadHorizon', '4', '4 weeks', '4 أسابيع', 30),
  ('LookAheadHorizon', '6', '6 weeks', '6 أسابيع', 40),
  ('LookAheadConstraint', 'None', 'No constraint', 'لا قيد', 10),
  ('LookAheadConstraint', 'Material', 'Material', 'المواد', 20),
  ('LookAheadConstraint', 'Access', 'Site access', 'الوصول للموقع', 30),
  ('LookAheadConstraint', 'Permit', 'Permit', 'التصريح', 40),
  ('LookAheadConstraint', 'Design', 'Design / approval', 'التصميم / الاعتماد', 50),
  ('LookAheadConstraint', 'Manpower', 'Manpower', 'العمالة', 60),
  ('LookAheadConstraint', 'Equipment', 'Equipment', 'المعدات', 70),
  ('LookAheadConstraint', 'Weather', 'Weather', 'الطقس', 80),
  ('LookAheadConstraint', 'Other', 'Other', 'أخرى', 90),
  ('LookAheadReady', 'Ready', 'Ready', 'جاهز', 10),
  ('LookAheadReady', 'AtRisk', 'At risk', 'معرض للخطر', 20),
  ('LookAheadReady', 'Blocked', 'Blocked', 'معطل', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('look_ahead', 'Look-Ahead Plan', 'خطة التطلع القريب', 'look_ahead', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 224)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('look_ahead', 'week_start', 'Week Starting', 'أسبوع يبدأ في', 'date', true, false, false, NULL, true, 'Plan', 10, NULL),
  ('look_ahead', 'horizon_weeks', 'Horizon', 'الأفق', 'list_code', false, false, false, NULL, false, 'Plan', 20, 'LookAheadHorizon'),
  ('look_ahead', 'activity', 'Activity', 'النشاط', 'text', true, false, false, NULL, true, 'Plan', 30, NULL),
  ('look_ahead', 'planned_start', 'Planned Start', 'البداية المخططة', 'date', true, false, false, NULL, true, 'Plan', 40, NULL),
  ('look_ahead', 'planned_end', 'Planned End', 'النهاية المخططة', 'date', true, false, false, NULL, true, 'Plan', 50, NULL),
  ('look_ahead', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Plan', 60, NULL),
  ('look_ahead', 'readiness', 'Readiness', 'الجاهزية', 'list_code', true, false, false, NULL, true, 'Constraint', 70, 'LookAheadReady'),
  ('look_ahead', 'constraint_kind', 'Constraint', 'القيد', 'list_code', false, false, false, NULL, true, 'Constraint', 80, 'LookAheadConstraint'),
  ('look_ahead', 'constraint_note', 'Constraint Note', 'تفاصيل القيد', 'text', false, false, false, NULL, false, 'Constraint', 90, NULL),
  ('look_ahead', 'constraint_due', 'Constraint Cleared By', 'موعد رفع القيد', 'date', false, false, false, NULL, true, 'Constraint', 100, NULL),
  ('look_ahead', 'permit_record_id', 'Permit', 'التصريح', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('look_ahead', 'procurement_record_id', 'Procurement Record', 'سجل المشتريات', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('look_ahead', 'issue_record_id', 'Issue', 'المشكلة', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('look_ahead', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 140, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('look_ahead', 'Plan', 'الخطة', 10),
    ('look_ahead', 'Constraint', 'القيود', 20),
    ('look_ahead', 'Links', 'الروابط', 30),
    ('look_ahead', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-LOOK-AHEAD', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","week_start","activity"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'look_ahead'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('look_ahead', 'registers', 71, '8263')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false, like the older links; switched on in Settings > Register links after the orphan check). A row is written only when the target register exists.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('look_ahead', 'contractor_record_id', 'contractors', NULL::text, false, ARRAY['contractor_name', 'team_name']::text[], false, 3000),
  ('look_ahead', 'permit_record_id', 'permits_hse', NULL::text, true, ARRAY['permit_type', 'status']::text[], false, 3001),
  ('look_ahead', 'procurement_record_id', 'procurement', NULL::text, false, ARRAY['po_wo_no', 'pr_no']::text[], false, 3002),
  ('look_ahead', 'issue_record_id', 'issues', NULL::text, true, ARRAY['issue_no', 'issue_category']::text[], false, 3003)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''look_ahead'', ''registers'', ''project'', 321, ''Look-Ahead Plan'', ''خطة التطلع القريب'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''look_ahead''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''look_ahead''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''look_ahead''');
  END IF;
END $$;
