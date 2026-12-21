-- 9654_settings_registry_remaining_keys (contract 0.15.9654): the last unregistered settings keys registered.
-- Mirror: db/sql/9654_settings_registry_remaining_keys.sql (kept byte-identical).
--
-- A full re-scan of the code corpus (settings seeds, calc_setting / log_setting readers, direct settings
-- reads in SQL and TypeScript, guarded-key triggers, system_values_catalogue(), dynamic key prefixes)
-- found twelve live keys still missing from settings_registry, so an admin could not see or edit them in one
-- place and the completeness check (9639/9642) still flagged the seeded ones. Each key below is declared
-- once with the default its seed/reader carries today, the validation its reader or door enforces, global
-- scope only (every reader reads the settings table, so a value at another layer would never apply), an
-- editor with Arabic and English labels, its owner door, its screen (the dedicated screen where one edits
-- it, else the Settings Registry screen through admin_save_setting), its audit policy and its where-used
-- consumers. No default value changes and an admin-set value is never touched:
--   calc.rfi_not_before_gate (bool, true; seeded 0016, calc_manual_milestone_guard);
--   security_alerts (object, the 0044 seed with the 0055 severity/email/trusted-network defaults filled
--   in and the later backup/job severities; owner log_set_alert_settings on its alerts screen, weakening
--   keeps its fresh step-up there);
--   forms.blank_rows.DN / .RN / .PAC (int, 3, at least 0; seeded 0712, lib_cw_blank_rows reads
--   forms.blank_rows.<kind> with the kind upper-cased, so the uppercase suffix is the live key);
--   email_change.verify_hours (int 1 to 168, default 24, no seed row; idm_email_verify_hours);
--   stepup_max_age_seconds (int 30 to 3600, default 300, no seed row; the legacy step-up window
--   ops_limits_effective still honours until stepup.seconds is saved in ops.limits);
--   system.contract_version (text 0.15.<migration>, unrecorded by default; system_contract_version() for
--   the marketplace compatibility check, which now has an admin editing path instead of none);
--   logs.integrity.sync_max_rows (int, 200000; seeded 0055, the API integrity door);
--   library.archive (object, the library_archive_seed() config at version 0; owner
--   admin_set_library_archive on its Archive settings screen -- a live guarded key, not a test fixture);
--   mobile.features (object, {"enabled": false} off by default; owner admin_set_mobile_features on
--   Settings > Connect > Mobile, migration 9732 -- declared here so Connect Mobile displays over
--   the registry and completeness holds whichever carrier lands first).
-- Key validation: the registry key check of 9639 (table CHECK and admin_register_settings_key, mirrored
-- in the API schema) accepted lowercase only, which rejects the three live forms.blank_rows.<KIND> keys.
-- It is widened below to a lowercase first letter followed by letters, digits, . - and _; every existing
-- key still matches, and no other validation changes. No permission, role or grant change; RLS on
-- settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

-- The widened key check: drop the lowercase-only CHECK (9639, unnamed) and add the named one.
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'public.settings_registry'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%[a-z0-9._-]%'
  LOOP
    EXECUTE format('ALTER TABLE public.settings_registry DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conrelid = 'public.settings_registry'::regclass
                    AND conname = 'settings_registry_key_check') THEN
    ALTER TABLE public.settings_registry
      ADD CONSTRAINT settings_registry_key_check CHECK (key ~ '^[a-z][A-Za-z0-9._-]*$');
  END IF;
END $$;

-- The register door checks the same shape: patch it in place from its live body (idempotent).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_register_settings_key(text,text,text,jsonb,text,text,text,text)'::regprocedure);
  IF position('^[a-z][A-Za-z0-9._-]*$' IN def) = 0 THEN
    IF position('^[a-z][a-z0-9._-]*$' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_register_settings_key: the key shape anchor was not found';
    END IF;
    def := replace(def, '^[a-z][a-z0-9._-]*$', '^[a-z][A-Za-z0-9._-]*$');
    def := replace(def, 'key is lowercase letters, digits, . - and _, 128 characters at most.',
                        'key starts with a lowercase letter, then letters, digits, . - and _, 128 characters at most.');
    EXECUTE def;
  END IF;
END $$;

-- The twelve live keys, declared once. ON CONFLICT DO NOTHING, so an administrator's own registration or
-- attribution edit is never overwritten by re-running this migration.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('calc.rfi_not_before_gate', 'calc', 'bool', 'true'::jsonb, 'admin_save_setting', '/settings/registry', 'The edited Site RFI date may not be earlier than the RFI Readiness gate (rules.md section 2.1, ASSUMPTION).',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{}'::jsonb, '{"control":"switch","section":"data/registry","label_en":"Site RFI date not before its gate","label_ar":"تاريخ RFI للموقع لا يسبق بوابته","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/sla/rules","en":"Site RFI milestone guard","ar":"حارس معلم RFI للموقع"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('security_alerts', 'security', 'object', '{"failed_sign_ins":{"count":5,"minutes":15},"failed_by_ip":{"count":20,"minutes":15},"large_export_rows":5000,"new_ip":true,"severity":{"failed_sign_ins":"medium","failed_sign_ins_ip":"medium","new_ip":"low","large_export":"medium","admin_set_changed":"high","alert_settings_weakened":"high","malware_upload":"high","break_glass_used":"critical","backup_missing":"high","backup_late":"high","job_failed":"medium"},"email_min_severity":"low","trusted_networks":[],"version":1}'::jsonb, 'log_set_alert_settings', '/settings/security-alerts', 'Security alert thresholds and severities: failed sign-ins per account and per address, the large-export row threshold, new-address alerts, the severity of each rule (retention_reduced and audit_integrity_failure stay critical), the lowest severity mailed, and trusted networks. Weakening needs a fresh step-up in the owner door.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"required_keys":["failed_sign_ins","failed_by_ip","large_export_rows","new_ip","version"]}'::jsonb, '{"control":"json","section":"security/alerts","label_en":"Security alert thresholds","label_ar":"عتبات تنبيهات الأمان","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/alerts","en":"Security alert settings","ar":"إعدادات تنبيهات الأمان"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('forms.blank_rows.DN', 'forms', 'int', '3'::jsonb, 'admin_save_setting', '/settings/registry', 'Blank lines the CW DN form prints after the last line (design/forms/bindings.md).',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":0}'::jsonb, '{"control":"number","section":"documents/forms","label_en":"CW DN form blank lines","label_ar":"الأسطر الفارغة في نموذج CW DN","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/warehouse","en":"CW DN form","ar":"نموذج CW DN"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('forms.blank_rows.RN', 'forms', 'int', '3'::jsonb, 'admin_save_setting', '/settings/registry', 'Blank lines the CW RN form prints after the last line.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":0}'::jsonb, '{"control":"number","section":"documents/forms","label_en":"CW RN form blank lines","label_ar":"الأسطر الفارغة في نموذج CW RN","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/warehouse","en":"CW RN form","ar":"نموذج CW RN"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('forms.blank_rows.PAC', 'forms', 'int', '3'::jsonb, 'admin_save_setting', '/settings/registry', 'Blank rows the CW PAC form prints after the last BoQ row.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":0}'::jsonb, '{"control":"number","section":"documents/forms","label_en":"CW PAC form blank rows","label_ar":"الصفوف الفارغة في نموذج CW PAC","order":102}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/warehouse","en":"CW PAC form","ar":"نموذج CW PAC"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('email_change.verify_hours', 'email_change', 'int', '24'::jsonb, 'admin_save_setting', '/settings/registry', 'Hours a mailed email-change verification code stays valid (1 to 168, 24 when absent).',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":1,"max":168}'::jsonb, '{"control":"number","section":"security/passkeys","label_en":"Email-change code hours","label_ar":"ساعات صلاحية رمز تغيير البريد","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/profile","en":"Email-change verification","ar":"التحقق من تغيير البريد"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('stepup_max_age_seconds', 'security', 'int', '300'::jsonb, 'admin_save_setting', '/settings/registry', 'Legacy step-up window in seconds (30 to 3600, 300 when absent): honoured until an admin saves stepup.seconds in ops.limits (Settings > Security > Limits), which then wins.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":30,"max":3600}'::jsonb, '{"control":"number","section":"security/limits","label_en":"Step-up window, legacy (seconds)","label_ar":"نافذة التأكيد الإضافي، القديمة (ثوانٍ)","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/limits","en":"Step-up window","ar":"نافذة التأكيد الإضافي"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('system.contract_version', 'system', 'text', 'null'::jsonb, 'admin_save_setting', '/settings/registry', 'The current contract version of the system (0.15.<migration>), read by the marketplace release compatibility check. Unrecorded (null) reports the range as unverified, never as failed.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"pattern":"^0\\.15\\.[0-9]+$","max_length":40}'::jsonb, '{"control":"text","section":"data/registry","label_en":"System contract version","label_ar":"إصدار عقد النظام","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Marketplace release compatibility","ar":"توافق إصدارات المتجر"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('logs.integrity.sync_max_rows', 'logs', 'int', '200000'::jsonb, 'admin_save_setting', '/settings/registry', 'Largest chain range the integrity button checks inside one request; a larger check runs as a job.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"min":1}'::jsonb, '{"control":"number","section":"security/retention","label_en":"Integrity synchronous check rows","label_ar":"صفوف فحص السلامة الفوري","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/logs/integrity","en":"Log integrity check","ar":"فحص سلامة السجلات"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('library.archive', 'library', 'object', '{"config":{"hidden":[],"order":[],"default_columns":["site","site_name","region","cluster","doc_type","doc_number","version","status","task","uploaded_by","uploaded_at","approved_by","approved_at"],"zip_limit":500},"version":0}'::jsonb, 'admin_set_library_archive', '/settings/library-archive', 'The cards of Library > Archive (hidden, order), the default columns of the Archive list and the bulk zip limit (1 to 5000), with its If-Match version.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"required_keys":["config","version"]}'::jsonb, '{"control":"json","section":"documents/archive","label_en":"Library Archive cards and columns","label_ar":"بطاقات وأعمدة أرشيف المكتبة","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/documents/archive","en":"Archive settings","ar":"إعدادات الأرشيف"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('due_dates.escalation', 'notifications', 'object', '{"enabled":false,"overdue_days":[1,3,7],"escalate_after_days":3,"quiet_start":22,"quiet_end":7,"channels":{"in_app":true,"email":false,"push":false},"version":0}'::jsonb, 'admin_set_due_date_escalation', '/settings/alerts/due-dates', 'Due-date overdue reminders and escalation ladder (9886): overdue days, escalation delay, quiet hours and channels. Off by default; external channels off.',
   'settings registry remaining keys (9654): live key verified in code, declared with its reader default and limits', now(), ARRAY['global'], '{"required_keys":["enabled","overdue_days","escalate_after_days","quiet_start","quiet_end","channels"]}'::jsonb, '{"control":"json","section":"alerts/policy","label_en":"Due-date overdue escalation","label_ar":"تصعيد تجاوز تاريخ الاستحقاق","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/policy","en":"Due-date escalation panel","ar":"لوحة تصعيد تواريخ الاستحقاق"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('mobile.features', 'mobile', 'object', '{"enabled": false}'::jsonb, 'admin_set_mobile_features', '/settings/connect/mobile', 'Connect Mobile (9732): the full settings contract under settings, plus mirror keys. Off by default. Includes the server address (server.productionUrl, https origin only, empty by default; server.apiPath; runtime override off by default), distribution, auth/device, offline, Connect, employee services, push, capture, location, accessibility, lifecycle, bearer scope, attendance and release settings. Changed only through admin_set_mobile_features with a reason and a step-up.',
   'settings registry remaining keys (9654): Connect Mobile key declared so mobile displays over the registry whichever carrier lands first', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/mobile","label_en":"Connect Mobile settings","label_ar":"إعدادات Connect Mobile","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/mobile","en":"Connect Mobile settings screen","ar":"شاشة إعدادات Connect Mobile"},{"surface":"mobile","route":"/connect/mobile","en":"Connect Mobile app","ar":"تطبيق Connect Mobile"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_remaining_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9654, 'registered', 12),
        'The last unregistered settings keys registered; registry key validation widened for uppercase suffixes (migration 9654, contract 0.15.9654).');
