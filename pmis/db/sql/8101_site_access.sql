-- 8101_site_access: Site Access Register register. Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/8101_site_access.sql (kept identical to prisma/migrations/8101_site_access/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AccessPermitStatus', 'Entry permit status', 'حالة تصريح الدخول', false, 'pending', false, 'Entry permit status list for site_access (Settings > Dropdown lists).'),
  ('KeyCustody', 'Key custody', 'حيازة المفتاح', false, 'pending', false, 'Key custody list for site_access (Settings > Dropdown lists).'),
  ('EscortRule', 'Escort rule', 'قاعدة المرافقة', false, 'pending', false, 'Escort rule list for site_access (Settings > Dropdown lists).'),
  ('AccessMethod', 'Access method', 'طريقة الدخول', false, 'pending', false, 'Access method list for site_access (Settings > Dropdown lists).'),
  ('HolderType', 'Permit holder type', 'نوع حامل التصريح', false, 'pending', false, 'Permit holder type list for site_access (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AccessPermitStatus', 'Requested', 'Requested', 'مطلوب', 10),
  ('AccessPermitStatus', 'Approved', 'Approved', 'معتمد', 20),
  ('AccessPermitStatus', 'Active', 'Active', 'ساري', 30),
  ('AccessPermitStatus', 'Expired', 'Expired', 'منتهي', 40),
  ('AccessPermitStatus', 'Revoked', 'Revoked', 'ملغي', 50),
  ('AccessPermitStatus', 'Returned', 'Returned / closed', 'مُعاد / مغلق', 60),
  ('KeyCustody', 'InBox', 'In key box', 'في صندوق المفاتيح', 10),
  ('KeyCustody', 'CheckedOut', 'Checked out', 'مُسلَّم', 20),
  ('KeyCustody', 'Returned', 'Returned', 'مُعاد', 30),
  ('KeyCustody', 'Lost', 'Lost', 'مفقود', 40),
  ('EscortRule', 'None', 'No escort', 'بدون مرافقة', 10),
  ('EscortRule', 'EscortRequired', 'Escort required', 'مرافقة مطلوبة', 20),
  ('EscortRule', 'AuthorizedOnly', 'Authorized persons only', 'المخولون فقط', 30),
  ('AccessMethod', 'KeyBox', 'Key box', 'صندوق مفاتيح', 10),
  ('AccessMethod', 'Padlock', 'Padlock', 'قفل', 20),
  ('AccessMethod', 'SmartLock', 'Smart lock', 'قفل ذكي', 30),
  ('AccessMethod', 'Guard', 'Guard / gate', 'حارس / بوابة', 40),
  ('AccessMethod', 'Other', 'Other', 'أخرى', 50),
  ('HolderType', 'Staff', 'Staff', 'موظف', 10),
  ('HolderType', 'Contractor', 'Contractor', 'مقاول', 20),
  ('HolderType', 'Visitor', 'Visitor', 'زائر', 30),
  ('HolderType', 'Authority', 'Authority', 'جهة رسمية', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_access', 'Site Access Register', 'سجل دخول المواقع', 'site_access', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8101)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_access', 'permit_no', 'Permit No.', 'رقم التصريح', 'text', true, false, false, NULL, true, 'Permit', 10, NULL),
  ('site_access', 'holder_name', 'Holder Name', 'اسم الحامل', 'text', true, false, false, NULL, true, 'Permit', 20, NULL),
  ('site_access', 'holder_type', 'Holder Type', 'نوع الحامل', 'list_code', true, false, false, NULL, true, 'Permit', 30, 'HolderType'),
  ('site_access', 'permit_status', 'Permit Status', 'حالة التصريح', 'list_code', true, false, false, NULL, true, 'Permit', 40, 'AccessPermitStatus'),
  ('site_access', 'valid_from', 'Valid From', 'ساري من', 'date', true, false, false, NULL, true, 'Permit', 50, NULL),
  ('site_access', 'valid_to', 'Valid To / Expiry', 'ساري حتى / الانتهاء', 'date', true, false, false, NULL, true, 'Permit', 60, NULL),
  ('site_access', 'access_method', 'Access Method', 'طريقة الدخول', 'list_code', true, false, false, NULL, true, 'Access', 70, 'AccessMethod'),
  ('site_access', 'key_box_ref', 'Key Box Ref.', 'مرجع صندوق المفاتيح', 'text', false, false, false, NULL, true, 'Access', 80, NULL),
  ('site_access', 'lock_code_ref', 'Lock Code Reference (ciphertext record only, never plaintext)', 'مرجع رمز القفل (سجل مشفر فقط، لا نص صريح أبدا)', 'text', false, false, false, NULL, false, 'Access', 90, NULL),
  ('site_access', 'access_instructions', 'Access Instructions', 'تعليمات الدخول', 'text', false, false, false, NULL, false, 'Access', 100, NULL),
  ('site_access', 'escort_rule', 'Escort Rule', 'قاعدة المرافقة', 'list_code', true, false, false, NULL, true, 'Access', 110, 'EscortRule'),
  ('site_access', 'key_custody', 'Key Custody', 'حيازة المفتاح', 'list_code', false, false, false, NULL, true, 'Custody', 120, 'KeyCustody'),
  ('site_access', 'checked_out_date', 'Checked Out Date', 'تاريخ التسليم', 'date', false, false, false, NULL, false, 'Custody', 130, NULL),
  ('site_access', 'returned_date', 'Returned Date', 'تاريخ الإعادة', 'date', false, false, false, NULL, false, 'Custody', 140, NULL),
  ('site_access', 'alert_lead_days', 'Expiry Alert Lead Days', 'أيام تنبيه الانتهاء', 'number', false, false, false, NULL, false, 'Custody', 150, NULL),
  ('site_access', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 160, NULL),
  ('site_access', 'person_ref', 'Person Ref.', 'مرجع الشخص', 'text', false, false, false, NULL, false, 'Links', 170, NULL),
  ('site_access', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 180, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_access', 'Permit', 'التصريح', 10),
    ('site_access', 'Access', 'الدخول', 20),
    ('site_access', 'Custody', 'الحيازة', 30),
    ('site_access', 'Links', 'الروابط', 40),
    ('site_access', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-ACCESS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["permit_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_access'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_access', 'registers', 8101, '8101')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_access', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''site_access'', ''registers'', ''project'', 8101, ''Site Access Register'', ''سجل دخول المواقع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_access''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_access''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_access''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,site_access}', '{"field": "valid_to", "lead_days": [30, 14, 7, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'site_access');

-- Lock codes are never stored in plaintext and never in register data: only ciphertext in this closed table,
-- written/read through SECURITY DEFINER doors owned by the definer role. RLS is enabled with no pmis_app policy
-- (closed to the app role) and app_grants.sql revokes the blanket grant, so the blanket grant cannot reopen it.
CREATE TABLE IF NOT EXISTS public.site_access_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_ref text NOT NULL,
  ciphertext text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz
);
ALTER TABLE public.site_access_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_access_secrets FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.site_access_secrets FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.site_access_secrets;
    CREATE POLICY rls_definer ON public.site_access_secrets FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
