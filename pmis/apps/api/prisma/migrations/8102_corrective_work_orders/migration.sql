-- 8102_corrective_work_orders: Corrective Work Orders register. Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/8102_corrective_work_orders.sql (kept identical to prisma/migrations/8102_corrective_work_orders/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('CwoStatus', 'Work order status', 'حالة أمر العمل', false, 'pending', false, 'Work order status list for corrective_work_orders (Settings > Dropdown lists).'),
  ('CwoPriority', 'Work order priority', 'أولوية أمر العمل', false, 'pending', false, 'Work order priority list for corrective_work_orders (Settings > Dropdown lists).'),
  ('CwoSource', 'Report source', 'مصدر البلاغ', false, 'pending', false, 'Report source list for corrective_work_orders (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('CwoStatus', 'Reported', 'Reported', 'مُبلَّغ', 10),
  ('CwoStatus', 'Triaged', 'Triaged', 'مُفرز', 20),
  ('CwoStatus', 'Assigned', 'Assigned', 'مُسند', 30),
  ('CwoStatus', 'InProgress', 'In progress', 'قيد التنفيذ', 40),
  ('CwoStatus', 'WaitingParts', 'Waiting for parts', 'بانتظار القطع', 50),
  ('CwoStatus', 'Resolved', 'Resolved', 'تم الإصلاح', 60),
  ('CwoStatus', 'Closed', 'Closed', 'مغلق', 70),
  ('CwoStatus', 'Reopened', 'Reopened', 'أُعيد فتحه', 80),
  ('CwoPriority', 'Critical', 'Critical', 'حرجة', 10),
  ('CwoPriority', 'High', 'High', 'عالية', 20),
  ('CwoPriority', 'Medium', 'Medium', 'متوسطة', 30),
  ('CwoPriority', 'Low', 'Low', 'منخفضة', 40),
  ('CwoSource', 'Breakdown', 'Breakdown / break-fix', 'عطل', 10),
  ('CwoSource', 'Inspection', 'Inspection', 'تفتيش', 20),
  ('CwoSource', 'Defect', 'Defect / snag', 'عيب', 30),
  ('CwoSource', 'Alarm', 'Alarm', 'إنذار', 40),
  ('CwoSource', 'Other', 'Other', 'أخرى', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('corrective_work_orders', 'Corrective Work Orders', 'أوامر العمل التصحيحية', 'corrective_work_orders', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8102)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('corrective_work_orders', 'wo_no', 'Work Order No.', 'رقم أمر العمل', 'text', true, false, false, NULL, true, 'Report', 10, NULL),
  ('corrective_work_orders', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Report', 20, NULL),
  ('corrective_work_orders', 'description', 'Description', 'الوصف', 'text', false, false, false, NULL, false, 'Report', 30, NULL),
  ('corrective_work_orders', 'source', 'Source', 'المصدر', 'list_code', true, false, false, NULL, true, 'Report', 40, 'CwoSource'),
  ('corrective_work_orders', 'priority', 'Priority', 'الأولوية', 'list_code', true, false, false, NULL, true, 'Triage', 50, 'CwoPriority'),
  ('corrective_work_orders', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Triage', 60, 'CwoStatus'),
  ('corrective_work_orders', 'reported_date', 'Reported Date', 'تاريخ البلاغ', 'date', true, false, false, NULL, true, 'Report', 70, NULL),
  ('corrective_work_orders', 'triage_date', 'Triage Date', 'تاريخ الفرز', 'date', false, false, false, NULL, false, 'Triage', 80, NULL),
  ('corrective_work_orders', 'sla_due_date', 'SLA Due Date', 'تاريخ استحقاق SLA', 'date', false, false, false, NULL, true, 'Triage', 90, NULL),
  ('corrective_work_orders', 'assignee_ref', 'Assignee Ref.', 'مرجع المُسند إليه', 'text', false, false, false, NULL, true, 'Assignment', 100, NULL),
  ('corrective_work_orders', 'asset_ref', 'Asset Ref.', 'مرجع الأصل', 'text', false, false, false, NULL, true, 'Links', 110, NULL),
  ('corrective_work_orders', 'defect_record_id', 'Defect / Quality Record', 'سجل العيب / الجودة', 'text', false, false, false, NULL, true, 'Links', 120, NULL),
  ('corrective_work_orders', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('corrective_work_orders', 'spare_parts', 'Spare Parts', 'قطع الغيار', 'text', false, false, false, NULL, false, 'Cost', 140, NULL),
  ('corrective_work_orders', 'parts_cost', 'Parts Cost', 'تكلفة القطع', 'number', false, false, false, NULL, false, 'Cost', 150, NULL),
  ('corrective_work_orders', 'labour_cost', 'Labour Cost', 'تكلفة العمالة', 'number', false, false, false, NULL, false, 'Cost', 160, NULL),
  ('corrective_work_orders', 'total_cost', 'Total Cost', 'التكلفة الإجمالية', 'number', false, false, false, NULL, true, 'Cost', 170, NULL),
  ('corrective_work_orders', 'closure_evidence', 'Closure Evidence', 'دليل الإغلاق', 'text', false, false, false, NULL, false, 'Closure', 180, NULL),
  ('corrective_work_orders', 'closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', false, false, false, NULL, false, 'Closure', 190, NULL),
  ('corrective_work_orders', 'recurrence_of', 'Recurrence Of (work order no.)', 'تكرار لأمر العمل', 'text', false, false, false, NULL, false, 'Closure', 200, NULL),
  ('corrective_work_orders', 'recurrence_count', 'Recurrence Count', 'عدد التكرار', 'number', false, false, false, NULL, false, 'Closure', 210, NULL),
  ('corrective_work_orders', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 220, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('corrective_work_orders', 'Report', 'البلاغ', 10),
    ('corrective_work_orders', 'Triage', 'الفرز', 20),
    ('corrective_work_orders', 'Assignment', 'الإسناد', 30),
    ('corrective_work_orders', 'Links', 'الروابط', 40),
    ('corrective_work_orders', 'Cost', 'التكلفة', 50),
    ('corrective_work_orders', 'Closure', 'الإغلاق', 60),
    ('corrective_work_orders', 'Remark', 'ملاحظة', 70)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-CORRECTIVE-WORK-ORDERS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["wo_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'corrective_work_orders'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('corrective_work_orders', 'registers', 8102, '8102')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('corrective_work_orders', 'defect_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 500),
  ('corrective_work_orders', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 501)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''corrective_work_orders'', ''registers'', ''project'', 8102, ''Corrective Work Orders'', ''أوامر العمل التصحيحية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''corrective_work_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''corrective_work_orders''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''corrective_work_orders''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,corrective_work_orders}', '{"field": "sla_due_date", "lead_days": [7, 3, 1, 0]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'corrective_work_orders');
