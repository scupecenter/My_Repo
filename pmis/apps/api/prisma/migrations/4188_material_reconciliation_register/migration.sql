-- 4188_material_reconciliation_register: the Material Reconciliation register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4188_material_reconciliation_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('ReconStatus', 'Reconciliation status', 'حالة التسوية', false, 'pending', false, 'The status of a material reconciliation row (AH-71-C).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('ReconStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('ReconStatus', 'Confirmed', 'Confirmed', 'مؤكدة', 20),
  ('ReconStatus', 'Disputed', 'Disputed', 'متنازع عليها', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('material_reconciliation', 'Material Reconciliation', 'تسوية المواد', 'material_reconciliation', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 227)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('material_reconciliation', 'recon_date', 'Reconciliation Date', 'تاريخ التسوية', 'date', true, true, false, NULL, true, 'Reconciliation', 10, NULL),
  ('material_reconciliation', 'row_kind', 'Row Kind', 'نوع السطر', 'list', true, false, false, '["Reconciliation", "Adjustment"]'::jsonb, true, 'Reconciliation', 20, NULL),
  ('material_reconciliation', 'item_desc', 'Item', 'البند', 'text', true, false, false, NULL, true, 'Reconciliation', 30, NULL),
  ('material_reconciliation', 'status', 'Status', 'الحالة', 'list_code', false, false, false, NULL, true, 'Reconciliation', 40, 'ReconStatus'),
  ('material_reconciliation', 'contract_qty', 'Contract Quantity', 'الكمية التعاقدية', 'number', false, false, false, NULL, false, 'Quantities', 50, NULL),
  ('material_reconciliation', 'received_qty', 'Received Quantity', 'الكمية المستلمة', 'number', false, false, false, NULL, false, 'Quantities', 60, NULL),
  ('material_reconciliation', 'issued_qty', 'Issued Quantity', 'الكمية المنصرفة', 'number', false, false, false, NULL, false, 'Quantities', 70, NULL),
  ('material_reconciliation', 'installed_qty', 'Installed Quantity', 'الكمية المركبة', 'number', false, false, false, NULL, true, 'Quantities', 80, NULL),
  ('material_reconciliation', 'variance_qty', 'Variance', 'الفرق', 'number', false, false, false, NULL, false, 'Quantities', 90, NULL),
  ('material_reconciliation', 'boq_record_id', 'BOQ Line', 'بند الكميات', 'text', false, false, false, NULL, false, 'Links', 100, NULL),
  ('material_reconciliation', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 110, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('material_reconciliation', 'Reconciliation', 'التسوية', 10),
    ('material_reconciliation', 'Quantities', 'الكميات', 20),
    ('material_reconciliation', 'Links', 'الروابط', 30),
    ('material_reconciliation', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-MATERIAL-RECONCILIATION', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","recon_date","item_desc"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'material_reconciliation'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('material_reconciliation', 'registers', 49, '4188')
ON CONFLICT (key) DO NOTHING;

-- Declared link (1155 wrote this row but it never landed: the source register did not exist when 1155 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged). enforce = false, like the older links.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('material_reconciliation', 'boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 505)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''material_reconciliation'', ''registers'', ''project'', 308, ''Material Reconciliation'', ''تسوية المواد'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''material_reconciliation''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''material_reconciliation''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''material_reconciliation''');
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
    ('material_reconciliation', 1, ARRAY['INV_SUP']),
    ('material_reconciliation', 2, ARRAY[]::text[]),
    ('material_reconciliation', 3, ARRAY['PROJ_SUPPORT'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;
