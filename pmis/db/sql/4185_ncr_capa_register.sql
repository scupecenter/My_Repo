-- 4185_ncr_capa_register: the NCR & Corrective Actions register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4185_ncr_capa_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('NcrSource', 'NCR source', 'مصدر عدم المطابقة', false, 'pending', false, 'Where a non-conformance was raised (AH-71-C).'),
  ('NcrSeverity', 'NCR severity', 'خطورة عدم المطابقة', false, 'pending', false, 'The severity of a non-conformance (AH-71-C).'),
  ('NcrStatus', 'NCR status', 'حالة عدم المطابقة', false, 'pending', false, 'The status of a non-conformance and its corrective action (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('NcrSource', 'HSE', 'HSE', 'السلامة', 10),
  ('NcrSource', 'Quality', 'Quality', 'الجودة', 20),
  ('NcrSource', 'Audit', 'Audit', 'التدقيق', 30),
  ('NcrSource', 'Client', 'Client', 'العميل', 40),
  ('NcrSource', 'Supplier', 'Supplier', 'المورد', 50),
  ('NcrSource', 'Site', 'Site', 'الموقع', 60),
  ('NcrSeverity', 'Critical', 'Critical', 'حرجة', 10),
  ('NcrSeverity', 'Major', 'Major', 'كبيرة', 20),
  ('NcrSeverity', 'Minor', 'Minor', 'صغيرة', 30),
  ('NcrStatus', 'Open', 'Open', 'مفتوحة', 10),
  ('NcrStatus', 'InProgress', 'In progress', 'قيد المعالجة', 20),
  ('NcrStatus', 'Closed', 'Closed', 'مغلقة', 30),
  ('NcrStatus', 'Verified', 'Verified', 'تم التحقق منها', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('ncr_capa', 'NCR & Corrective Actions', 'عدم المطابقة والإجراءات التصحيحية', 'ncr_capa', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 224)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('ncr_capa', 'ncr_no', 'NCR No.', 'رقم عدم المطابقة', 'text', true, false, false, NULL, true, 'NCR', 10, NULL),
  ('ncr_capa', 'source', 'Source', 'المصدر', 'list_code', true, false, false, NULL, true, 'NCR', 20, 'NcrSource'),
  ('ncr_capa', 'raised_date', 'Raised Date', 'تاريخ الإبلاغ', 'date', true, true, false, NULL, true, 'NCR', 30, NULL),
  ('ncr_capa', 'description', 'Description', 'الوصف', 'text', true, false, false, NULL, false, 'NCR', 40, NULL),
  ('ncr_capa', 'severity', 'Severity', 'الخطورة', 'list_code', false, false, false, NULL, true, 'NCR', 50, 'NcrSeverity'),
  ('ncr_capa', 'status', 'Status', 'الحالة', 'list_code', false, false, false, NULL, true, 'NCR', 60, 'NcrStatus'),
  ('ncr_capa', 'root_cause', 'Root Cause', 'السبب الجذري', 'text', false, false, false, NULL, false, 'Corrective action', 70, NULL),
  ('ncr_capa', 'corrective_action', 'Corrective Action', 'الإجراء التصحيحي', 'text', false, false, false, NULL, false, 'Corrective action', 80, NULL),
  ('ncr_capa', 'action_owner', 'Action Owner', 'مسؤول الإجراء', 'user', false, false, false, NULL, false, 'Corrective action', 90, NULL),
  ('ncr_capa', 'due_date', 'Due Date', 'تاريخ الاستحقاق', 'date', false, false, false, NULL, false, 'Corrective action', 100, NULL),
  ('ncr_capa', 'closed_date', 'Closed Date', 'تاريخ الإغلاق', 'date', false, true, false, NULL, false, 'Closure', 110, NULL),
  ('ncr_capa', 'verification', 'Verification', 'التحقق', 'text', false, false, false, NULL, false, 'Closure', 120, NULL),
  ('ncr_capa', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 130, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('ncr_capa', 'NCR', 'عدم المطابقة', 10),
    ('ncr_capa', 'Corrective action', 'الإجراء التصحيحي', 20),
    ('ncr_capa', 'Closure', 'الإغلاق', 30),
    ('ncr_capa', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-NCR-CAPA', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","ncr_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'ncr_capa'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('ncr_capa', 'registers', 46, '4185')
ON CONFLICT (key) DO NOTHING;

-- The source field the 1155 link needs (G-B02): lessons_learned.ncr_record_id does not exist as a register_field yet.
-- Added in the 1087 pattern: the last section of its register, after the last field.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT 'lessons_learned', 'ncr_record_id', 'NCR Record (optional)', 'سجل عدم المطابقة (اختياري)', 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = 'lessons_learned' ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = 'lessons_learned'), 0) + 5
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'lessons_learned')
ON CONFLICT (register_key, code) DO NOTHING;

-- Declared link (1155 wrote this row but it never landed: the target register did not exist when 1155 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged). enforce = false, like the older links.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('lessons_learned', 'ncr_record_id', 'ncr_capa', NULL::text, false, ARRAY['ncr_no', 'source']::text[], false, 541)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''ncr_capa'', ''registers'', ''project'', 305, ''NCR & Corrective Actions'', ''عدم المطابقة والإجراءات التصحيحية'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''ncr_capa''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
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

-- Matrix cells (G-C1: a new register seeds its holders; it is not left B10-only). Two levels like every register
-- (019/0035): L1 entry (matrix cell level 1) and L2 approve (matrix cell level 3; level-2 cells retired). The middle
-- cell (level 2) is seeded empty and stays unused, the post-0035 shape of the older rows: the Matrix test reads it as
-- unused. Default holders by role code, editable in the Matrix screen; nothing existing is overwritten.
DO $seed$
DECLARE r record; cid uuid; ids uuid[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('ncr_capa', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('ncr_capa', 2, ARRAY[]::text[]),
    ('ncr_capa', 3, ARRAY['CW_TL', 'TE_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
