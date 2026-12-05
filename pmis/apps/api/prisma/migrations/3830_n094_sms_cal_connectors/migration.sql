-- 3830_n094_sms_cal_connectors: the SMS gateway and Google/Outlook calendar connector registers (N-094, items C-068 and C-070) and their master switches, OFF by default. Registers and switches only: no sending and no syncing.
-- Mirror: db/sql/3830_n094_sms_cal_connectors.sql (kept identical).
-- Row N-094-SMS-CAL of the build list, owner decision 2026-12-02 (N-094 with all connectors, off by default). Additive only: no existing table, function, grant or permission changes. No grant is seeded (no permission widening).
-- Secrets are never stored: each connector row names the environment variable holding its token (auth_env); the token itself stays in ops.
-- Rollout: Applies to: two new global registers holding the connector rows, editable like every register, plus the settings connector_sms and connector_calendar, both enabled = false. NOT applied: the send path and the sync path. Sending an SMS or syncing a calendar touches external services; that work waits for its own decision, as the owner approved the connectors locked by default. Named follow-up: the send/sync hooks plus the Settings switch screen.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('SmsProvider', 'SMS gateway provider', 'مزود بوابة الرسائل النصية', false, 'pending', false, 'Who carries the SMS traffic (N-094).'),
  ('CalProvider', 'Calendar provider', 'مزود التقويم', false, 'pending', false, 'Which calendar service a connector talks to (N-094).'),
  ('CalDirection', 'Calendar sync direction', 'اتجاه مزامنة التقويم', false, 'pending', false, 'Export only, import only or two-way (N-094).'),
  ('CalContent', 'Calendar sync content', 'محتوى مزامنة التقويم', false, 'pending', false, 'What the connector carries (N-094).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('SmsProvider', 'twilio', 'Twilio', 'Twilio', 10),
  ('SmsProvider', 'infobip', 'Infobip', 'Infobip', 20),
  ('SmsProvider', 'generic_http', 'Generic HTTP gateway', 'بوابة HTTP عامة', 30),
  ('CalProvider', 'google', 'Google Calendar', 'تقويم Google', 10),
  ('CalProvider', 'outlook', 'Outlook / Microsoft 365', 'Outlook / Microsoft 365', 20),
  ('CalDirection', 'export', 'Export only', 'تصدير فقط', 10),
  ('CalDirection', 'import', 'Import only', 'استيراد فقط', 20),
  ('CalDirection', 'two_way', 'Two-way', 'ثنائي الاتجاه', 30),
  ('CalContent', 'planned_work', 'Planned work', 'العمل المخطط', 10),
  ('CalContent', 'leave', 'Leave', 'الإجازات', 20),
  ('CalContent', 'milestones', 'Milestones', 'المعالم', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('sms_connectors', 'SMS Connectors', 'موصلات الرسائل النصية', 'sms_connectors', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 228),
  ('calendar_connectors', 'Calendar Connectors', 'موصلات التقويم', 'calendar_connectors', 'register', false, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 229)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('sms_connectors', 'provider', 'Provider', 'المزود', 'list_code', true, false, false, NULL, true, 'Gateway', 10, 'SmsProvider'),
  ('sms_connectors', 'display_name', 'Display Name', 'الاسم الظاهر', 'text', true, false, false, NULL, true, 'Gateway', 20, NULL),
  ('sms_connectors', 'endpoint_url', 'Endpoint URL', 'رابط الخدمة', 'text', true, false, false, NULL, false, 'Gateway', 30, NULL),
  ('sms_connectors', 'sender_id', 'Sender ID', 'هوية المرسل', 'text', false, false, false, NULL, false, 'Gateway', 40, NULL),
  ('sms_connectors', 'auth_env', 'Token env var', 'متغير بيئة الرمز', 'text', false, false, false, NULL, false, 'Secret reference', 50, NULL),
  ('sms_connectors', 'enabled', 'Enabled', 'مفعّل', 'yes_no', false, false, false, NULL, true, 'Gateway', 60, NULL),
  ('sms_connectors', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 70, NULL),
  ('calendar_connectors', 'provider', 'Provider', 'المزود', 'list_code', true, false, false, NULL, true, 'Calendar', 10, 'CalProvider'),
  ('calendar_connectors', 'account_email', 'Account Email', 'بريد الحساب', 'text', true, false, false, NULL, false, 'Calendar', 20, NULL),
  ('calendar_connectors', 'calendar_id', 'Calendar ID', 'معرف التقويم', 'text', true, false, false, NULL, true, 'Calendar', 30, NULL),
  ('calendar_connectors', 'direction', 'Direction', 'الاتجاه', 'list_code', true, false, false, NULL, false, 'Calendar', 40, 'CalDirection'),
  ('calendar_connectors', 'content', 'Content', 'المحتوى', 'list_code', false, false, false, NULL, false, 'Calendar', 50, 'CalContent'),
  ('calendar_connectors', 'auth_env', 'Token env var', 'متغير بيئة الرمز', 'text', false, false, false, NULL, false, 'Secret reference', 60, NULL),
  ('calendar_connectors', 'enabled', 'Enabled', 'مفعّل', 'yes_no', false, false, false, NULL, true, 'Calendar', 70, NULL),
  ('calendar_connectors', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 80, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('sms_connectors', 'Gateway', 'البوابة', 10),
    ('sms_connectors', 'Secret reference', 'مرجع السر', 20),
    ('sms_connectors', 'Remark', 'ملاحظة', 30),
    ('calendar_connectors', 'Calendar', 'التقويم', 10),
    ('calendar_connectors', 'Secret reference', 'مرجع السر', 20),
    ('calendar_connectors', 'Remark', 'ملاحظة', 30)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SMS-CONNECTORS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["provider", "display_name"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'sms_connectors'
ON CONFLICT (template_id) DO NOTHING;
INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-CAL-CONNECTORS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["provider", "calendar_id"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'calendar_connectors'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

-- The connector rows hold no site and no Master column (as car_dispatcher and financial_advances, 0076): TPL-MASTER keeps its sheets, these two get no sheet in it. Idempotent.
UPDATE register_definitions SET rules = rules || '{"master_export": false}'::jsonb WHERE register_key IN ('sms_connectors', 'calendar_connectors');

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('sms_connectors', 'registers', 50, '3830'), ('calendar_connectors', 'registers', 51, '3830')
ON CONFLICT (key) DO NOTHING;

-- The data reset: patched in place and idempotently, anchored on the Tools & Equipment row (0597), which every sibling patch keeps.
DO $$
DECLARE def text;
  add text := E'\n    (''sms_connectors'', ''registers'', ''project'', 309, ''SMS Connectors'', ''موصلات الرسائل النصية'', ''{sites}''::text[]),\n    (''calendar_connectors'', ''registers'', ''project'', 310, ''Calendar Connectors'', ''موصلات التقويم'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''sms_connectors''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''sms_connectors''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''sms_connectors'', ''calendar_connectors''');
  END IF;
END $$;

-- The master switches: OFF. Nothing reads them yet (no send path, no sync path).
INSERT INTO settings (key, value, description, updated_at)
VALUES ('connector_sms', '{"enabled": false}'::jsonb, 'N-094: SMS gateway connectors. Off by default; the connector rows are the SMS Connectors register. The send path is not built yet.', now()),
       ('connector_calendar', '{"enabled": false}'::jsonb, 'N-094: Google/Outlook calendar connectors. Off by default; the connector rows are the Calendar Connectors register. The sync path is not built yet.', now())
ON CONFLICT (key) DO NOTHING;
