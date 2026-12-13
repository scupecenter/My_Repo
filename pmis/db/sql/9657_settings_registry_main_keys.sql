-- 9657_settings_registry_main_keys (contract 0.15.9657): the settings keys seeded on main since the
-- registry audit, registered in the central registry.
-- Mirror: db/sql/9657_settings_registry_main_keys.sql (kept byte-identical).
--
-- Main-in union: while this carrier was open, main seeded eight settings keys the registry (9639-9654)
-- does not declare, so the completeness check would flag them in in_settings_missing and an admin could
-- not see or edit them in one place. Each key below is declared once with the default its main seed
-- carries today, global scope only (every reader reads the settings table), an editor with Arabic and
-- English labels, its owner door, its screen, its audit policy and its where-used consumers:
--   approvals.limits (1420, admin_save_approval_limits, Settings > Workflow > Approval limits);
--   logs.legal_hold (1844, log_set_legal_hold, Settings > Security > Retention);
--   connector_sms / connector_calendar (3830, off by default, no dedicated screen yet, so the
--   Settings Registry screen through admin_save_setting);
--   rag.thresholds (4918, admin_save_rag_thresholds, Settings > Screens > RAG);
--   attendance.config (9416, attendance_config_set, Settings > Screens > Attendance, off by default);
--   reports.library.suggest_tags / reports.library.show_counts (10260, on by default, Settings > Data >
--   Report library through admin_save_setting).
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('approvals.limits', 'approvals', 'object', '{"version": 0, "rows": []}'::jsonb, 'admin_save_approval_limits', '/settings/workflow/approval-limits', 'Approval limits per register, role, level and amount (migration 1420). Empty rows: no limit.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","rows"]}'::jsonb, '{"control":"json","section":"workflow/approval-limits","label_en":"Approval limits","label_ar":"حدود الاعتماد","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/workflow/approval-limits","en":"Approval limits screen","ar":"شاشة حدود الاعتماد"}]'::jsonb),
  ('logs.legal_hold', 'logs', 'object', '{"enabled":false,"scope":["audit_log"],"matter":"","hold_until":null,"notify_on_release":true,"version":1}'::jsonb, 'log_set_legal_hold', '/settings/log-retention', 'Legal hold on log purge (migration 1844), off by default.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","scope","version"]}'::jsonb, '{"control":"json","section":"security/retention","label_en":"Log legal hold","label_ar":"الحجز القانوني للسجلات","order":120}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/security/retention","en":"Log retention and legal hold screen","ar":"شاشة الاحتفاظ بالسجلات والحجز القانوني"}]'::jsonb),
  ('connector_sms', 'connectors', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/registry', 'SMS gateway connectors (migration 3830). Off by default; the connector rows are the SMS Connectors register.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"SMS gateway connectors","label_ar":"موصّلات بوابة SMS","order":130}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('connector_calendar', 'connectors', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/registry', 'Google/Outlook calendar connectors (migration 3830). Off by default; the connector rows are the Calendar Connectors register.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Calendar connectors","label_ar":"موصّلات التقويم","order":131}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb),
  ('rag.thresholds', 'rag', 'object', '{}'::jsonb, 'admin_save_rag_thresholds', '/settings/screens/rag', 'The RAG threshold contexts, one row per context {enabled, green, amber} (migration 4918). Empty: catalogue defaults.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"screens/rag","label_en":"RAG thresholds","label_ar":"عتبات RAG","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/rag","en":"RAG thresholds screen","ar":"شاشة عتبات RAG"}]'::jsonb),
  ('attendance.config', 'attendance', 'object', '{"version": 0, "enabled": false, "clock_in_enabled": true, "clock_out_enabled": true, "radius_m": 50, "site_radius": {}, "beyond_radius": "refuse", "off_site_clock_enabled": false, "off_site_approval": false, "off_site_reason_required": true, "accuracy_floor_m": 100, "offline_queue_enabled": true, "offline_max_age_hours": 72, "captured_at_future_tolerance_min": 5, "notifications_enabled": true, "notify_approver_on_off_site": true, "notify_employee_on_decision": true, "audit_enabled": true, "shifts": [{"code": "day", "start": "08:00", "end": "16:00", "grace_min": 15}]}'::jsonb, 'attendance_config_set', '/settings/screens/attendance', 'Attendance clock-in and clock-out with GPS (migration 9416). Off by default.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"screens/attendance","label_en":"Attendance settings","label_ar":"إعدادات الحضور","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/attendance","en":"Attendance settings screen","ar":"شاشة إعدادات الحضور"}]'::jsonb),
  ('reports.library.suggest_tags', 'reports', 'boolean', 'true'::jsonb, 'admin_save_setting', '/settings/data/report-library', 'Report library (migration 10260): show suggested tags for a report. On by default.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"data/report-library","label_en":"Suggested report tags","label_ar":"وسوم التقارير المقترحة","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb),
  ('reports.library.show_counts', 'reports', 'boolean', 'true'::jsonb, 'admin_save_setting', '/settings/data/report-library', 'Report library (migration 10260): show per-folder and per-tag report counts. On by default.',
   'settings registry main keys (9657): key seeded on main, declared with its seed default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"toggle","section":"data/report-library","label_en":"Report library counts","label_ar":"أعداد مكتبة التقارير","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_main_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9657, 'registered', 8),
        'The settings keys seeded on main registered in the central registry (migration 9657, contract 0.15.9657).');
