-- 99990_jira_erp_registry_guard: registry declarations for the jira/erp system-values keys.
-- Mirror: db/sql/99990_jira_erp_registry_guard.sql (kept byte-identical).
--
-- Migration 7230 adds the jira and erp groups to system_values_catalogue(), but 7230 replays
-- before the settings registry (9639) in lexicographic order, so the six keys were never declared
-- and the registry completeness check flags them in in_system_values_missing. Declared once here
-- with their catalogue defaults, global scope, editor labels, owner door, screen, audit policy
-- and consumers. No value change; an admin-set value is untouched. Defines no function, table or
-- policy, so the 9997 policy sweep and 9998 definer patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('jira.enabled', 'jira', 'bool', 'false'::jsonb, 'admin_save_system_values', '/settings/system-values/jira', 'Jira issue mirror on (migration 7230): off by default, the interval job mirrors the configured project only while this is on.',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"data/values","label_en":"Jira mirror on","label_ar":"تشغيل مرآة Jira","order":0}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: jira","ar":"قيم النظام: Jira"}]'::jsonb),
  ('jira.sync_interval_minutes', 'jira', 'int', '60'::jsonb, 'admin_save_system_values', '/settings/system-values/jira', 'Jira mirror sync interval in minutes (5 to 1440, migration 7230).',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{"min":5,"max":1440}'::jsonb, '{"control":"number","section":"data/values","label_en":"Sync interval (minutes)","label_ar":"فترة المزامنة (دقائق)","order":1}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: jira","ar":"قيم النظام: Jira"}]'::jsonb),
  ('jira.max_items_per_run', 'jira', 'int', '50'::jsonb, 'admin_save_system_values', '/settings/system-values/jira', 'Most Jira issues mirrored per run (1 to 200, migration 7230).',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{"min":1,"max":200}'::jsonb, '{"control":"number","section":"data/values","label_en":"Most issues per run","label_ar":"أقصى قضايا في التشغيل","order":2}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: jira","ar":"قيم النظام: Jira"}]'::jsonb),
  ('erp.enabled', 'erp', 'bool', 'false'::jsonb, 'admin_save_system_values', '/settings/system-values/erp', 'ERP mirror on (migration 7230 catalogue row): off by default.',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"data/values","label_en":"ERP mirror on","label_ar":"تشغيل مرآة ERP","order":0}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: erp","ar":"قيم النظام: ERP"}]'::jsonb),
  ('erp.sync_interval_minutes', 'erp', 'int', '60'::jsonb, 'admin_save_system_values', '/settings/system-values/erp', 'ERP mirror sync interval in minutes (5 to 1440, migration 7230 catalogue row).',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{"min":5,"max":1440}'::jsonb, '{"control":"number","section":"data/values","label_en":"Sync interval (minutes)","label_ar":"فترة المزامنة (دقائق)","order":1}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: erp","ar":"قيم النظام: ERP"}]'::jsonb),
  ('erp.max_items_per_run', 'erp', 'int', '100'::jsonb, 'admin_save_system_values', '/settings/system-values/erp', 'Most ERP items mirrored per run (1 to 500, migration 7230 catalogue row).',
   'settings registry guard (99990): key added by 7230 before the registry, declared with its catalogue default', now(), ARRAY['global'], '{"min":1,"max":500}'::jsonb, '{"control":"number","section":"data/values","label_en":"Most items per run","label_ar":"أقصى عناصر في التشغيل","order":2}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/values","en":"System values: erp","ar":"قيم النظام: ERP"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('jira_erp_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('settings', jsonb_build_array('jira.enabled', 'jira.sync_interval_minutes', 'jira.max_items_per_run', 'erp.enabled', 'erp.sync_interval_minutes', 'erp.max_items_per_run')),
        'Registry declarations for the jira/erp system-values keys added by 7230 (migration 99990).');
