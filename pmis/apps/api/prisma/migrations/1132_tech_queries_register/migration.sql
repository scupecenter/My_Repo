-- 1132_tech_queries_register: the Technical Queries and Submittals log: due date, revision, status and reply for each query, drawing submittal or method statement of a site, with the contractor and the task it holds back.
-- Mirror: db/sql/1131_tech_queries_register.sql (kept identical).
-- Row G-3 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. The due date feeds the expiry radar (7 and 3 days). Follow-ups named on this row: the SLA clock on the review time, and blocking the linked task while a query is open. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('TqKind', 'Query / submittal kind', 'نوع الاستفسار أو التسليم', false, 'pending', false, 'What a technical-queries row is (G-3).'),
  ('TqStatus', 'Query / submittal status', 'حالة الاستفسار أو التسليم', false, 'pending', false, 'Where a query or submittal stands (G-3).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('TqKind', 'TQ', 'Technical query', 'استفسار فني', 10),
  ('TqKind', 'Drawing', 'Drawing submittal', 'تسليم رسم', 20),
  ('TqKind', 'MethodStatement', 'Method statement', 'بيان طريقة', 30),
  ('TqKind', 'Material', 'Material submittal', 'تسليم مواد', 40),
  ('TqKind', 'Other', 'Other', 'أخرى', 50),
  ('TqStatus', 'Open', 'Open', 'مفتوح', 10),
  ('TqStatus', 'Submitted', 'Submitted', 'مرسل', 20),
  ('TqStatus', 'Approved', 'Approved', 'معتمد', 30),
  ('TqStatus', 'ApprovedComments', 'Approved with comments', 'معتمد بملاحظات', 40),
  ('TqStatus', 'Rejected', 'Rejected', 'مرفوض', 50),
  ('TqStatus', 'Closed', 'Closed', 'مغلق', 60)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('tech_queries', 'Technical Queries & Submittals', 'الاستفسارات الفنية والتسليمات', 'tech_queries', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 217)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('tech_queries', 'tq_no', 'Reference', 'المرجع', 'text', true, false, false, NULL, true, 'Query', 10, NULL),
  ('tech_queries', 'kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Query', 20, 'TqKind'),
  ('tech_queries', 'subject', 'Subject', 'الموضوع', 'text', true, false, false, NULL, true, 'Query', 30, NULL),
  ('tech_queries', 'revision', 'Revision', 'المراجعة', 'text', false, false, false, NULL, true, 'Query', 40, NULL),
  ('tech_queries', 'submitted_date', 'Submitted', 'تاريخ الإرسال', 'date', false, false, false, NULL, false, 'Dates', 50, NULL),
  ('tech_queries', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, true, 'Dates', 60, NULL),
  ('tech_queries', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Status', 70, 'TqStatus'),
  ('tech_queries', 'reply_date', 'Reply Date', 'تاريخ الرد', 'date', false, false, false, NULL, false, 'Status', 80, NULL),
  ('tech_queries', 'reply_summary', 'Reply', 'الرد', 'text', false, false, false, NULL, false, 'Status', 90, NULL),
  ('tech_queries', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 100, NULL),
  ('tech_queries', 'task_code', 'Task Held Back', 'المهمة المتأثرة', 'text', false, false, false, NULL, false, 'Links', 110, NULL),
  ('tech_queries', 'issue_record_id', 'Issue', 'المشكلة', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('tech_queries', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('tech_queries', 'Query', 'الاستفسار', 10),
    ('tech_queries', 'Dates', 'التواريخ', 20),
    ('tech_queries', 'Status', 'الحالة', 30),
    ('tech_queries', 'Links', 'الروابط', 40),
    ('tech_queries', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-TECH-QUERIES', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "tq_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'tech_queries'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('tech_queries', 'registers', 39, '1132')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('tech_queries', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('tech_queries', 'issue_record_id', 'issues', NULL, true, ARRAY['code', 'title'], false, 501)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''tech_queries'', ''registers'', ''project'', 298, ''Technical Queries & Submittals'', ''الاستفسارات الفنية والتسليمات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''tech_queries''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''tech_queries''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''tech_queries''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,tech_queries}', '{"field": "due_date", "lead_days": [7, 3]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'tech_queries');
