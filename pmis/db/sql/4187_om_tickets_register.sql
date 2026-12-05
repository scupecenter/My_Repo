-- 4187_om_tickets_register: the O&M Tickets register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4187_om_tickets_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('OmTicketCategory', 'O&M ticket category', 'فئة تذكرة التشغيل والصيانة', false, 'pending', false, 'The category of an O&M ticket (AH-71-C).'),
  ('OmTicketPriority', 'O&M ticket priority', 'أولوية التذكرة', false, 'pending', false, 'The priority of an O&M ticket (AH-71-C).'),
  ('OmTicketStatus', 'O&M ticket status', 'حالة التذكرة', false, 'pending', false, 'The status of an O&M ticket (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('OmTicketCategory', 'Defect', 'Defect', 'عيب', 10),
  ('OmTicketCategory', 'Failure', 'Failure', 'عطل', 20),
  ('OmTicketCategory', 'Preventive', 'Preventive', 'وقائي', 30),
  ('OmTicketCategory', 'Request', 'Request', 'طلب', 40),
  ('OmTicketCategory', 'Inspection', 'Inspection', 'تفتيش', 50),
  ('OmTicketPriority', 'Low', 'Low', 'منخفضة', 10),
  ('OmTicketPriority', 'Medium', 'Medium', 'متوسطة', 20),
  ('OmTicketPriority', 'High', 'High', 'عالية', 30),
  ('OmTicketPriority', 'Critical', 'Critical', 'حرجة', 40),
  ('OmTicketStatus', 'Open', 'Open', 'مفتوحة', 10),
  ('OmTicketStatus', 'InProgress', 'In progress', 'قيد المعالجة', 20),
  ('OmTicketStatus', 'Resolved', 'Resolved', 'تم حلها', 30),
  ('OmTicketStatus', 'Closed', 'Closed', 'مغلقة', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('om_tickets', 'O&M Tickets', 'تذاكر التشغيل والصيانة', 'om_tickets', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 226)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('om_tickets', 'ticket_no', 'Ticket No.', 'رقم التذكرة', 'text', true, false, false, NULL, true, 'Ticket', 10, NULL),
  ('om_tickets', 'title', 'Title', 'العنوان', 'text', true, false, false, NULL, true, 'Ticket', 20, NULL),
  ('om_tickets', 'category', 'Category', 'الفئة', 'list_code', true, false, false, NULL, true, 'Ticket', 30, 'OmTicketCategory'),
  ('om_tickets', 'priority', 'Priority', 'الأولوية', 'list_code', false, false, false, NULL, true, 'Ticket', 40, 'OmTicketPriority'),
  ('om_tickets', 'status', 'Status', 'الحالة', 'list_code', false, false, false, NULL, true, 'Ticket', 50, 'OmTicketStatus'),
  ('om_tickets', 'reported_date', 'Reported Date', 'تاريخ الإبلاغ', 'date', true, true, false, NULL, true, 'Ticket', 60, NULL),
  ('om_tickets', 'description', 'Description', 'الوصف', 'text', false, false, false, NULL, false, 'Ticket', 70, NULL),
  ('om_tickets', 'assigned_to', 'Assigned To', 'المسند إليه', 'user', false, false, false, NULL, false, 'Assignment', 80, NULL),
  ('om_tickets', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, false, 'Assignment', 90, NULL),
  ('om_tickets', 'resolution', 'Resolution', 'الحل', 'text', false, false, false, NULL, false, 'Resolution', 100, NULL),
  ('om_tickets', 'resolved_date', 'Resolved Date', 'تاريخ الحل', 'date', false, true, false, NULL, false, 'Resolution', 110, NULL),
  ('om_tickets', 'warranty_record_id', 'Warranty Record', 'سجل الضمان', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('om_tickets', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('om_tickets', 'Ticket', 'التذكرة', 10),
    ('om_tickets', 'Assignment', 'الإسناد', 20),
    ('om_tickets', 'Resolution', 'الحل', 30),
    ('om_tickets', 'Links', 'الروابط', 40),
    ('om_tickets', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-OM-TICKETS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","ticket_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'om_tickets'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('om_tickets', 'registers', 48, '4187')
ON CONFLICT (key) DO NOTHING;

-- Declared link (1155 wrote this row but it never landed: the source register did not exist when 1155 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged). enforce = false, like the older links.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('om_tickets', 'warranty_record_id', 'warranty_dlp', NULL::text, true, ARRAY['warranty_kind', 'serial_no']::text[], false, 501)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''om_tickets'', ''registers'', ''project'', 307, ''O&M Tickets'', ''تذاكر التشغيل والصيانة'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''om_tickets''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''om_tickets''');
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
    ('om_tickets', 1, ARRAY['SITE_ENG_TE']),
    ('om_tickets', 2, ARRAY[]::text[]),
    ('om_tickets', 3, ARRAY['TE_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
