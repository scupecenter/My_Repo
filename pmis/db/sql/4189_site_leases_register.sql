-- 4189_site_leases_register: the Site Leases register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4189_site_leases_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('LeaseType', 'Lease type', 'نوع عقد الإيجار', false, 'pending', false, 'The type of site lease (AH-71-C).'),
  ('LeaseStatus', 'Lease status', 'حالة عقد الإيجار', false, 'pending', false, 'The status of a site lease (AH-71-C).'),
  ('LeaseFrequency', 'Lease payment frequency', 'دورية دفع الإيجار', false, 'pending', false, 'How often the rent of a site lease is paid (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('LeaseType', 'Land', 'Land', 'أرض', 10),
  ('LeaseType', 'Building', 'Building', 'مبنى', 20),
  ('LeaseType', 'Rooftop', 'Rooftop', 'سطح', 30),
  ('LeaseType', 'Access', 'Access', 'مرور', 40),
  ('LeaseType', 'Shelter', 'Shelter', 'ملجأ', 50),
  ('LeaseStatus', 'Active', 'Active', 'سارٍ', 10),
  ('LeaseStatus', 'Expired', 'Expired', 'منتهٍ', 20),
  ('LeaseStatus', 'Terminated', 'Terminated', 'مُنهى', 30),
  ('LeaseStatus', 'Renewed', 'Renewed', 'مُجدد', 40),
  ('LeaseFrequency', 'Monthly', 'Monthly', 'شهري', 10),
  ('LeaseFrequency', 'Quarterly', 'Quarterly', 'ربع سنوي', 20),
  ('LeaseFrequency', 'Annual', 'Annual', 'سنوي', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_leases', 'Site Leases', 'عقود إيجار المواقع', 'site_leases', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 228)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_leases', 'lease_no', 'Lease No.', 'رقم العقد', 'text', true, false, false, NULL, true, 'Lease', 10, NULL),
  ('site_leases', 'lease_type', 'Lease Type', 'نوع الإيجار', 'list_code', true, false, false, NULL, true, 'Lease', 20, 'LeaseType'),
  ('site_leases', 'status', 'Status', 'الحالة', 'list_code', false, false, false, NULL, true, 'Lease', 30, 'LeaseStatus'),
  ('site_leases', 'start_date', 'Start Date', 'تاريخ البداية', 'date', true, false, false, NULL, true, 'Lease', 40, NULL),
  ('site_leases', 'end_date', 'End Date', 'تاريخ النهاية', 'date', false, false, false, NULL, true, 'Lease', 50, NULL),
  ('site_leases', 'rent_amount', 'Rent Amount', 'قيمة الإيجار', 'number', false, false, false, NULL, false, 'Terms', 60, NULL),
  ('site_leases', 'payment_frequency', 'Payment Frequency', 'دورية الدفع', 'list_code', false, false, false, NULL, false, 'Terms', 70, 'LeaseFrequency'),
  ('site_leases', 'notice_date', 'Notice Date', 'تاريخ الإشعار', 'date', false, false, false, NULL, false, 'Terms', 80, NULL),
  ('site_leases', 'document_ref', 'Document Ref.', 'مرجع المستند', 'text', false, false, false, NULL, false, 'Terms', 90, NULL),
  ('site_leases', 'stakeholder_id', 'Stakeholder', 'صاحب المصلحة', 'text', false, false, false, NULL, true, 'Links', 100, NULL),
  ('site_leases', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 110, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_leases', 'Lease', 'الإيجار', 10),
    ('site_leases', 'Terms', 'الشروط', 20),
    ('site_leases', 'Links', 'الروابط', 30),
    ('site_leases', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-LEASES', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","lease_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_leases'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_leases', 'registers', 50, '4189')
ON CONFLICT (key) DO NOTHING;

-- Declared link (1155 wrote this row but it never landed: the source register did not exist when 1155 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged). enforce = false, like the older links.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_leases', 'stakeholder_id', 'stakeholder_directory', NULL::text, false, ARRAY['org_name', 'contact_name']::text[], false, 501)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''site_leases'', ''registers'', ''project'', 309, ''Site Leases'', ''عقود إيجار المواقع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_leases''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_leases''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_leases''');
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
    ('site_leases', 1, ARRAY['RF_ENG', 'MW_ENG', 'ACQ_TEAM']),
    ('site_leases', 2, ARRAY[]::text[]),
    ('site_leases', 3, ARRAY['RFD_ACQ_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
