-- 4186_stakeholder_directory_register: the Stakeholder Directory register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4186_stakeholder_directory_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('StakeholderType', 'Stakeholder type', 'نوع صاحب المصلحة', false, 'pending', false, 'The kind of stakeholder (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('StakeholderType', 'Owner', 'Owner', 'مالك', 10),
  ('StakeholderType', 'Landlord', 'Landlord', 'مؤجر', 20),
  ('StakeholderType', 'Authority', 'Authority', 'جهة رسمية', 30),
  ('StakeholderType', 'Contractor', 'Contractor', 'مقاول', 40),
  ('StakeholderType', 'Supplier', 'Supplier', 'مورد', 50),
  ('StakeholderType', 'Community', 'Community', 'المجتمع', 60),
  ('StakeholderType', 'Utility', 'Utility', 'خدمات', 70)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('stakeholder_directory', 'Stakeholder Directory', 'دليل أصحاب المصلحة', 'stakeholder_directory', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 225)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('stakeholder_directory', 'org_name', 'Organisation', 'الجهة', 'text', true, false, false, NULL, true, 'Organisation', 10, NULL),
  ('stakeholder_directory', 'org_type', 'Type', 'النوع', 'list_code', true, false, false, NULL, true, 'Organisation', 20, 'StakeholderType'),
  ('stakeholder_directory', 'scope', 'Scope', 'النطاق', 'text', false, false, false, NULL, false, 'Organisation', 30, NULL),
  ('stakeholder_directory', 'contact_name', 'Contact Name', 'اسم جهة الاتصال', 'text', true, false, false, NULL, true, 'Contact', 40, NULL),
  ('stakeholder_directory', 'contact_role', 'Contact Role', 'صفة جهة الاتصال', 'text', false, false, false, NULL, false, 'Contact', 50, NULL),
  ('stakeholder_directory', 'phone', 'Phone', 'الهاتف', 'text', false, false, false, NULL, false, 'Contact', 60, NULL),
  ('stakeholder_directory', 'email', 'Email', 'البريد الإلكتروني', 'text', false, false, false, NULL, false, 'Contact', 70, NULL),
  ('stakeholder_directory', 'address', 'Address', 'العنوان', 'text', false, false, false, NULL, false, 'Contact', 80, NULL),
  ('stakeholder_directory', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 90, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('stakeholder_directory', 'Organisation', 'الجهة', 10),
    ('stakeholder_directory', 'Contact', 'جهة الاتصال', 20),
    ('stakeholder_directory', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-STAKEHOLDER-DIRECTORY', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["org_name","contact_name"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'stakeholder_directory'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('stakeholder_directory', 'registers', 47, '4186')
ON CONFLICT (key) DO NOTHING;


-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''stakeholder_directory'', ''registers'', ''project'', 306, ''Stakeholder Directory'', ''دليل أصحاب المصلحة'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''stakeholder_directory''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''stakeholder_directory''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''stakeholder_directory''');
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
    ('stakeholder_directory', 1, ARRAY['PROJ_SUPPORT']),
    ('stakeholder_directory', 2, ARRAY[]::text[]),
    ('stakeholder_directory', 3, ARRAY['PM'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
