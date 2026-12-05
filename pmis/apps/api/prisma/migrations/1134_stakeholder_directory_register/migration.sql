-- 1134_stakeholder_directory_register: the Stakeholder and Contact Directory beyond acquisition: one linkable reference for electricity, municipality, security and other contacts, used by permits and issues. Managed in Settings (lists) and linked from Permits & HSE and Issue Log.
-- Mirror: db/sql/1134_stakeholder_directory_register.sql (kept identical).
-- Row G-9 of the build list. Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Rollout (decRC-1): Applies to: a new register with its template, Settings lists, Matrix row, nav entry, data-reset part and declared register links. Links added to existing registers: Permits & HSE and Issue Log each get a Stakeholder field (register_fields rows, additive) and a declared link to this directory. Not applied: Acquisition keeps its own landlord contacts (personal data) and is not merged. No permission change: no grant seeded, Matrix row empty. No security settings touched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('StakeholderCategory', 'Stakeholder category', 'فئة الجهة', false, 'pending', false, 'The kind of outside party a directory entry is (G-9).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('StakeholderCategory', 'Electricity', 'Electricity utility', 'شركة الكهرباء', 10),
  ('StakeholderCategory', 'Municipality', 'Municipality / council', 'البلدية', 20),
  ('StakeholderCategory', 'Security', 'Security authority', 'الجهة الأمنية', 30),
  ('StakeholderCategory', 'Aviation', 'Civil aviation', 'الطيران المدني', 40),
  ('StakeholderCategory', 'Regulator', 'Telecom regulator', 'هيئة الاتصالات', 50),
  ('StakeholderCategory', 'Environment', 'Environment authority', 'هيئة البيئة', 60),
  ('StakeholderCategory', 'Community', 'Community / local leader', 'المجتمع المحلي', 70),
  ('StakeholderCategory', 'Other', 'Other', 'أخرى', 80)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('stakeholder_directory', 'Stakeholder Directory', 'دليل الجهات', 'stakeholder_directory', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 219)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('stakeholder_directory', 'org_name', 'Organisation', 'الجهة', 'text', true, false, false, NULL, true, 'Party', 10, NULL),
  ('stakeholder_directory', 'category', 'Category', 'الفئة', 'list_code', true, false, false, NULL, true, 'Party', 20, 'StakeholderCategory'),
  ('stakeholder_directory', 'contact_name', 'Contact Person', 'جهة الاتصال', 'text', false, false, false, NULL, true, 'Contact', 30, NULL),
  ('stakeholder_directory', 'role_title', 'Role', 'الوظيفة', 'text', false, false, false, NULL, false, 'Contact', 40, NULL),
  ('stakeholder_directory', 'phone', 'Phone', 'الهاتف', 'text', false, false, false, NULL, true, 'Contact', 50, NULL),
  ('stakeholder_directory', 'email', 'Email', 'البريد', 'text', false, false, false, NULL, false, 'Contact', 60, NULL),
  ('stakeholder_directory', 'region_note', 'Region / Area', 'المنطقة', 'text', false, false, false, NULL, true, 'Contact', 70, NULL),
  ('stakeholder_directory', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 80, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('stakeholder_directory', 'Party', 'الجهة', 10),
    ('stakeholder_directory', 'Contact', 'الاتصال', 20),
    ('stakeholder_directory', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-STAKEHOLDER-DIRECTORY', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["org_name", "contact_name"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'stakeholder_directory'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('stakeholder_directory', 'registers', 41, '1134')
ON CONFLICT (key) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''stakeholder_directory'', ''registers'', ''project'', 300, ''Stakeholder Directory'', ''دليل الجهات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''stakeholder_directory''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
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


-- Stakeholder field on Permits & HSE and Issue Log (additive columns of existing registers) and the declared links to this directory.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('permits_hse', 'stakeholder_id', 'Stakeholder', 'الجهة', 'text', false, false, false, NULL, false, 'Permit', 900, NULL),
  ('issues', 'stakeholder_id', 'Stakeholder', 'الجهة', 'text', false, false, false, NULL, false, 'Issue', 900, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order) VALUES
  ('permits_hse', 'stakeholder_id', 'stakeholder_directory', NULL, false, ARRAY['org_name', 'contact_name'], false, 520),
  ('issues', 'stakeholder_id', 'stakeholder_directory', NULL, false, ARRAY['org_name', 'contact_name'], false, 521)
ON CONFLICT (register_key, field_code) DO NOTHING;
