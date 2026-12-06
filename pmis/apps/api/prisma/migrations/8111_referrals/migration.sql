-- 8111_referrals: Referrals register (إحالات). Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/8111_referrals.sql (kept identical to prisma/migrations/8111_referrals/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('ReferralStatus', 'Referral status', 'حالة الإحالة', false, 'pending', false, 'Referral status list for referrals (Settings > Dropdown lists).'),
  ('ReferralParty', 'Referred-to party', 'الجهة المُحال إليها', false, 'pending', true, 'Referred-to party list for referrals (Settings > Dropdown lists).'),
  ('ReferralPriority', 'Referral priority', 'أولوية الإحالة', false, 'pending', false, 'Referral priority list for referrals (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('ReferralStatus', 'Draft', 'Draft', 'مسودة', 10),
  ('ReferralStatus', 'Sent', 'Sent', 'مُرسلة', 20),
  ('ReferralStatus', 'Acknowledged', 'Acknowledged', 'مُستلمة', 30),
  ('ReferralStatus', 'InProgress', 'In progress', 'قيد المعالجة', 40),
  ('ReferralStatus', 'Resolved', 'Resolved', 'محلولة', 50),
  ('ReferralStatus', 'Closed', 'Closed', 'مغلقة', 60),
  ('ReferralStatus', 'Rejected', 'Rejected', 'مرفوضة', 70),
  ('ReferralParty', 'GECOL', 'GECOL (electricity)', 'الشركة العامة للكهرباء', 10),
  ('ReferralParty', 'HLC', 'High Lands Council / HLC', 'المجلس الأعلى للدولة / الجهة', 20),
  ('ReferralParty', 'Municipality', 'Municipality', 'البلدية', 30),
  ('ReferralParty', 'Owner', 'Site owner', 'مالك الموقع', 40),
  ('ReferralParty', 'Consultant', 'Consultant', 'الاستشاري', 50),
  ('ReferralParty', 'InternalTeam', 'Internal team', 'فريق داخلي', 60),
  ('ReferralParty', 'Other', 'Other', 'أخرى', 70),
  ('ReferralPriority', 'Normal', 'Normal', 'عادية', 10),
  ('ReferralPriority', 'High', 'High', 'عالية', 20),
  ('ReferralPriority', 'Urgent', 'Urgent', 'عاجلة', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('referrals', 'Referrals', 'الإحالات', 'referrals', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8111)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('referrals', 'ref_no', 'Referral No.', 'رقم الإحالة', 'text', true, false, false, NULL, true, 'Referral', 10, NULL),
  ('referrals', 'subject', 'Subject', 'الموضوع', 'text', true, false, false, NULL, true, 'Referral', 20, NULL),
  ('referrals', 'party', 'Referred To', 'الجهة المُحال إليها', 'list_code', true, false, false, NULL, true, 'Referral', 30, 'ReferralParty'),
  ('referrals', 'party_ref', 'Party Reference / Contact', 'مرجع / اتصال الجهة', 'text', false, false, false, NULL, true, 'Referral', 40, NULL),
  ('referrals', 'priority', 'Priority', 'الأولوية', 'list_code', true, false, false, NULL, true, 'Referral', 50, 'ReferralPriority'),
  ('referrals', 'letter_ref', 'Letter Ref.', 'مرجع الخطاب', 'text', false, false, false, NULL, false, 'Referral', 60, NULL),
  ('referrals', 'sent_date', 'Sent Date', 'تاريخ الإرسال', 'date', true, false, false, NULL, true, 'Referral', 70, NULL),
  ('referrals', 'status', 'Status', 'الحالة', 'list_code', true, false, false, NULL, true, 'Follow-up', 80, 'ReferralStatus'),
  ('referrals', 'response_due_date', 'Response Due Date', 'تاريخ استحقاق الرد', 'date', false, false, false, NULL, true, 'Follow-up', 90, NULL),
  ('referrals', 'response', 'Response', 'الرد', 'text', false, false, false, NULL, false, 'Follow-up', 100, NULL),
  ('referrals', 'response_date', 'Response Date', 'تاريخ الرد', 'date', false, false, false, NULL, false, 'Follow-up', 110, NULL),
  ('referrals', 'outcome', 'Outcome', 'النتيجة', 'text', false, false, false, NULL, false, 'Follow-up', 120, NULL),
  ('referrals', 'contractor_record_id', 'Related Contractor', 'المقاول المرتبط', 'text', false, false, false, NULL, false, 'Links', 130, NULL),
  ('referrals', 'quality_record_id', 'Related Quality Record', 'سجل الجودة المرتبط', 'text', false, false, false, NULL, false, 'Links', 140, NULL),
  ('referrals', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 150, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('referrals', 'Referral', 'الإحالة', 10),
    ('referrals', 'Follow-up', 'المتابعة', 20),
    ('referrals', 'Links', 'الروابط', 30),
    ('referrals', 'Remark', 'ملاحظة', 40)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-REFERRALS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["ref_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'referrals'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('referrals', 'registers', 8111, '8111')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('referrals', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500),
  ('referrals', 'quality_record_id', 'quality', NULL, true, ARRAY['code', 'name'], false, 501)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''referrals'', ''registers'', ''project'', 8111, ''Referrals'', ''الإحالات'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''referrals''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''referrals''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''referrals''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,referrals}', '{"field": "response_due_date", "lead_days": [14, 7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'referrals');
