-- 1137_warranty_dlp_register: the Warranty and Defects Liability Period tracker: a counter per site and per as-built serial, starting at PAC (preliminary acceptance, Ahmed correction 13:14:23) and ended by FAC; the start point is a list in Settings; alert before expiry; claims linked to supplier or contractor and snags.
-- Mirror: db/sql/1136_warranty_dlp_register.sql (kept identical).
-- Row GR-4 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Start basis is a Settings list (default PAC). Months by scope type and contractor are rows of the register itself (months field) and the next follow-up adds the Settings table of default months. Follow-ups named on this row: auto-create the site counter when PAC is approved; as-built serial rows created from the as-built register. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('WarrantyKind', 'Warranty kind', 'نوع الضمان', false, 'pending', false, 'Warranty or defects liability (GR-4).'),
  ('WarrantyStartBasis', 'Warranty start basis', 'بداية الضمان', false, 'pending', false, 'Which milestone starts the counter; PAC by default, FAC ends it (GR-4).'),
  ('WarrantyClaim', 'Warranty claim status', 'حالة مطالبة الضمان', false, 'pending', false, 'Claim status (GR-4).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('WarrantyKind', 'SiteDlp', 'Site defects liability', 'فترة العيوب للموقع', 10),
  ('WarrantyKind', 'Equipment', 'Equipment warranty', 'ضمان المعدة', 20),
  ('WarrantyStartBasis', 'PAC', 'PAC (preliminary acceptance)', 'الاستلام المبدئي PAC', 10),
  ('WarrantyStartBasis', 'Install', 'Installation date', 'تاريخ التركيب', 20),
  ('WarrantyStartBasis', 'OnAir', 'On-air date', 'تاريخ التشغيل', 30),
  ('WarrantyClaim', 'None', 'No claim', 'لا مطالبة', 10),
  ('WarrantyClaim', 'Raised', 'Raised', 'مرفوعة', 20),
  ('WarrantyClaim', 'Accepted', 'Accepted', 'مقبولة', 30),
  ('WarrantyClaim', 'Rejected', 'Rejected', 'مرفوضة', 40),
  ('WarrantyClaim', 'Resolved', 'Resolved', 'محلولة', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('warranty_dlp', 'Warranty / DLP Tracker', 'متابعة الضمان وفترة العيوب', 'warranty_dlp', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 222)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warranty_dlp', 'warranty_kind', 'Kind', 'النوع', 'list_code', true, false, false, NULL, true, 'Period', 10, 'WarrantyKind'),
  ('warranty_dlp', 'serial_no', 'As-Built Serial', 'الرقم التسلسلي', 'text', false, false, false, NULL, true, 'Period', 20, NULL),
  ('warranty_dlp', 'start_basis', 'Start Basis', 'أساس البداية', 'list_code', true, false, false, NULL, true, 'Period', 30, 'WarrantyStartBasis'),
  ('warranty_dlp', 'start_date', 'Start (PAC)', 'تاريخ البداية', 'date', true, false, false, NULL, true, 'Period', 40, NULL),
  ('warranty_dlp', 'months', 'Months', 'الأشهر', 'number', true, false, false, NULL, true, 'Period', 50, NULL),
  ('warranty_dlp', 'end_date', 'End Date', 'تاريخ الانتهاء', 'date', false, false, false, NULL, true, 'Period', 60, NULL),
  ('warranty_dlp', 'fac_date', 'FAC Date', 'تاريخ FAC', 'date', false, false, false, NULL, false, 'Period', 70, NULL),
  ('warranty_dlp', 'claim_status', 'Claim Status', 'حالة المطالبة', 'list_code', false, false, false, NULL, true, 'Claim', 80, 'WarrantyClaim'),
  ('warranty_dlp', 'claim_ref', 'Claim Reference', 'مرجع المطالبة', 'text', false, false, false, NULL, false, 'Claim', 90, NULL),
  ('warranty_dlp', 'claim_date', 'Claim Date', 'تاريخ المطالبة', 'date', false, false, false, NULL, false, 'Claim', 100, NULL),
  ('warranty_dlp', 'contractor_record_id', 'Contractor / Supplier', 'المقاول / المورد', 'text', false, false, false, NULL, true, 'Links', 110, NULL),
  ('warranty_dlp', 'as_built_record_id', 'As-Built Record', 'سجل كما نُفّذ', 'text', false, false, false, NULL, false, 'Links', 120, NULL),
  ('warranty_dlp', 'snag_record_id', 'Snag / Quality Record', 'سجل العيب', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('warranty_dlp', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 140, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('warranty_dlp', 'Period', 'الفترة', 10),
    ('warranty_dlp', 'Claim', 'المطالبة', 20),
    ('warranty_dlp', 'Links', 'الروابط', 30),
    ('warranty_dlp', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-WARRANTY-DLP', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["site_code", "warranty_kind", "serial_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'warranty_dlp'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('warranty_dlp', 'registers', 44, '1137')
ON CONFLICT (key) DO NOTHING;

-- Declared links (switched on in Settings > Register links after the orphan check; enforce = false, like the older links). A link whose target register is not installed yet is skipped.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('warranty_dlp', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('warranty_dlp', 'as_built_record_id', 'as_built', NULL, true, ARRAY['code', 'name'], false, 501),
  ('warranty_dlp', 'snag_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 502)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''warranty_dlp'', ''registers'', ''project'', 303, ''Warranty / DLP Tracker'', ''متابعة الضمان وفترة العيوب'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''warranty_dlp''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''warranty_dlp''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''warranty_dlp''');
  END IF;
END $$;


UPDATE settings
   SET value = jsonb_set(value, '{registers,warranty_dlp}', '{"field": "end_date", "lead_days": [60, 30, 7]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'warranty_dlp');
