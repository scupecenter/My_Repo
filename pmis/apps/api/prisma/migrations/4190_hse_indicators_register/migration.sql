-- 4190_hse_indicators_register: the HSE Indicators register (registers best-practice review 2026-12-05, AH-71 group (c)).
-- Mirror: db/sql/4190_hse_indicators_register.sql (kept identical).
-- Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout: a new register with its template, Settings lists, Matrix row (seeded L1/L2 holders, not B10-only), nav entry,
-- data-reset part and declared register links. The generic register page and the Data entry > Templates page pick it up;
-- no new table and no new endpoint: the register framework of 0019 runs the records, the steps, the levels and the views.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('hse_indicators', 'HSE Indicators', 'مؤشرات الصحة والسلامة والبيئة', 'hse_indicators', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 233)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('hse_indicators', 'period_start', 'Period Start', 'بداية الفترة', 'date', true, false, false, NULL, true, 'Period', 10, NULL),
  ('hse_indicators', 'period_end', 'Period End', 'نهاية الفترة', 'date', true, false, false, NULL, true, 'Period', 20, NULL),
  ('hse_indicators', 'man_hours', 'Man-Hours', 'ساعات العمل', 'number', false, false, false, NULL, true, 'Indicators', 30, NULL),
  ('hse_indicators', 'lti_count', 'Lost-Time Injuries', 'إصابات فقدان الوقت', 'number', false, false, false, NULL, true, 'Indicators', 40, NULL),
  ('hse_indicators', 'tri_count', 'Recordable Injuries', 'الإصابات المسجلة', 'number', false, false, false, NULL, false, 'Indicators', 50, NULL),
  ('hse_indicators', 'near_miss_count', 'Near Misses', 'حوادث وشيكة', 'number', false, false, false, NULL, false, 'Indicators', 60, NULL),
  ('hse_indicators', 'observation_count', 'Observations', 'ملاحظات', 'number', false, false, false, NULL, false, 'Indicators', 70, NULL),
  ('hse_indicators', 'ptw_count', 'Permits to Work', 'تصاريح العمل', 'number', false, false, false, NULL, false, 'Indicators', 80, NULL),
  ('hse_indicators', 'ncr_record_id', 'NCR Record', 'سجل عدم المطابقة', 'text', false, false, false, NULL, false, 'Links', 90, NULL),
  ('hse_indicators', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 100, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('hse_indicators', 'Period', 'الفترة', 10),
    ('hse_indicators', 'Indicators', 'المؤشرات', 20),
    ('hse_indicators', 'Links', 'الروابط', 30),
    ('hse_indicators', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-HSE-INDICATORS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code","period_start"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'hse_indicators'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('hse_indicators', 'registers', 63, '4190')
ON CONFLICT (key) DO NOTHING;

-- Declared link (1155 wrote this row but it never landed: the source register did not exist when 1155 ran,
-- and a recorded migration never runs again. It is re-declared here, unchanged). enforce = false, like the older links.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('hse_indicators', 'ncr_record_id', 'ncr_capa', NULL::text, true, ARRAY['ncr_no', 'source']::text[], false, 503)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently (the 0184 pattern: exact-marker replace, no regex),
-- anchored on the Warranty / DLP row (1137), which every sibling patch keeps.
DO $$
DECLARE def text;
  marker text := '    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
  add text := E'\n    (''hse_indicators'', ''registers'', ''project'', 314, ''HSE Indicators'', ''مؤشرات الصحة والسلامة والبيئة'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''hse_indicators''' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no warranty_dlp row to patch'; END IF;
    EXECUTE replace(def, marker, marker || add);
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

-- Matrix cells (G-C1: a new register seeds its holders; it is not left B10-only). Two levels like every register
-- (019/0035): L1 entry (matrix cell level 1) and L2 approve (matrix cell level 3; level-2 cells retired). The middle
-- cell (level 2) is seeded empty and stays unused, the post-0035 shape of the older rows: the Matrix test reads it as
-- unused. Default holders by role code, editable in the Matrix screen; nothing existing is overwritten.
DO $seed$
DECLARE r record; cid uuid; ids uuid[];
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('hse_indicators', 1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('hse_indicators', 2, ARRAY[]::text[]),
    ('hse_indicators', 3, ARRAY['CW_TL', 'TE_TL'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    IF r.lvl <> 2 AND cardinality(ids) = 0 THEN CONTINUE; END IF;
    INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $seed$;

-- EHS completion (ISDP-06): the indicator fields for the Permit to Work / PPE / certificate work of migration 4136,
-- so a period reports toolbox talks, PPE compliance, expired certificates, stop-work and the hazardous-work mix
-- beside ptw_count. Additive fields only; the register, its Matrix row and its links are unchanged.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('hse_indicators', 'toolbox_talk_count',      'Toolbox Talks',          'جلسات التوجيه',        'number', false, false, false, NULL, false, 'Indicators', 82, NULL),
  ('hse_indicators', 'ppe_compliance_pct',      'PPE Compliance %',       'نسبة الالتزام بالوقاية','number', false, false, false, NULL, false, 'Indicators', 84, NULL),
  ('hse_indicators', 'certificates_expired_count', 'Expired Certificates','الشهادات المنتهية',    'number', false, false, false, NULL, false, 'Indicators', 86, NULL),
  ('hse_indicators', 'stop_work_count',         'Stop-Work Orders',       'أوامر إيقاف العمل',    'number', false, false, false, NULL, false, 'Indicators', 88, NULL),
  ('hse_indicators', 'tower_climb_count',       'Tower Climbs',           'صعود الأبراج',         'number', false, false, false, NULL, false, 'Indicators', 89, NULL),
  ('hse_indicators', 'electrical_work_count',   'Electrical Works',       'الأعمال الكهربائية',   'number', false, false, false, NULL, false, 'Indicators', 89, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
