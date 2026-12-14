-- 9944_engines_registry_guard (contract 0.15.9944): the unified-engines settings keys
-- declared in the central registry on a fresh install.
-- Mirror: db/sql/9944_engines_registry_guard.sql (kept byte-identical).
--
-- 10962_settings_registry_engines_keys declares `engines` and `engines.import_learning`
-- on an existing install, but in lexical migration order 10962 runs before the registry
-- itself (9639), so on a fresh install its guarded insert is skipped and this guard
-- (10947/9679 pattern) declares both keys once the registry exists. Same rows, same
-- defaults; ON CONFLICT keeps whichever declaration landed first. No default value
-- changes and an admin-set value is never touched. No permission, role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('engines', 'engines', 'object', '{"import": {"enabled": true, "paste_max_rows": 5000, "inbox_enabled": true}, "export": {"enabled": true, "notify_on_done": true, "retention_days": 7}, "templates": {"enabled": true, "render_preview": true, "sanitize_html": true}}'::jsonb, 'admin_set_engines_settings', '/settings/data/engines', 'The unified engines settings (migration 10900): import (enabled, paste row cap, inbox alignment), export and print (door enabled, notify on done, retention days) and templates and forms (enabled, render preview, HTML sanitizer). Every engine is on by default, exactly as the migrated consumers behave.',
   'settings registry engines keys (10962): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["import","export","templates"]}'::jsonb, '{"control":"json","section":"data/engines","label_en":"Unified engines","label_ar":"المحركات الموحدة","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/engines","en":"Unified engines settings screen","ar":"شاشة إعدادات المحركات الموحدة"}]'::jsonb),
  ('engines.import_learning', 'engines', 'object', '{"enabled":false,"min_confirmations":2,"notify_on_learn":false,"channels":[],"label_en":"Import column-mapping learning","label_ar":"تعلّم ربط أعمدة الاستيراد"}'::jsonb, 'admin_save_setting', '/settings/registry', 'Import column-mapping learning (migration 10960): confirmed header-to-field mappings are learned per import profile and suggested back with a confidence. Off by default; notify_on_learn is off with empty central channels.',
   'settings registry engines keys (10962): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","min_confirmations","notify_on_learn","channels"]}'::jsonb, '{"control":"json","section":"data/engines","label_en":"Import column-mapping learning","label_ar":"تعلّم ربط أعمدة الاستيراد","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/engines","en":"Unified engines settings screen","ar":"شاشة إعدادات المحركات الموحدة"}]'::jsonb)
,
  ('reports.board_pack', 'reports', 'object', '{"enabled":false,"cadence":"monthly","day_of_month":1,"hour_utc":6,"format":"markdown","sections":["portfolio","finance","risk","benefits","decisions"],"recipients":[]}'::jsonb, 'admin_save_board_pack_settings', '/settings/data/engines', 'Governance board pack and telecom compute (migration 11722). Off by default; monthly cadence, markdown format.',
   'engines registry guard (9944): key seeded by 11722, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","cadence","format"]}'::jsonb, '{"control":"json","section":"data/engines","label_en":"Governance board pack","label_ar":"حزمة مجلس الحوكمة","order":102}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/engines","en":"Unified engines settings screen","ar":"شاشة إعدادات المحركات الموحدة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('engines_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9944, 'registered', 3),
        'The unified-engines settings keys declared in the central registry (migration 9944, contract 0.15.9944).');
