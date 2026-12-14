-- 10962_settings_registry_engines_keys (contract 0.15.10962): the unified-engines settings keys
-- registered in the central registry.
-- Mirror: db/sql/10962_settings_registry_engines_keys.sql (kept byte-identical).
--
-- This carrier seeds engines (10900) and engines.import_learning (10960) while the central
-- settings registry (9639-9660) does not declare them, so the completeness check flags both keys
-- in in_settings_missing and an admin cannot see them in one place. Each key is declared once with
-- the complete default its seed carries today, global scope only (every reader reads the settings
-- table), an editor with Arabic and English labels, its owner door, its screen, its audit policy
-- and its where-used consumers:
--   engines (10900, admin_set_engines_settings, Settings > Data > Engines);
--   engines.import_learning (10960, off by default, no dedicated screen yet, so the Settings
--   Registry screen through admin_save_setting).
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change; RLS on settings_registry is unchanged (9639). Notifications stay central (notify_emit).

-- Guarded: on a fresh install this migration runs before the registry (9639) in lexical
-- order, so 9944_engines_registry_guard declares the keys there; on an existing install
-- the insert below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('engines', 'engines', 'object', '{"import": {"enabled": true, "paste_max_rows": 5000, "inbox_enabled": true}, "export": {"enabled": true, "notify_on_done": true, "retention_days": 7}, "templates": {"enabled": true, "render_preview": true, "sanitize_html": true}}'::jsonb, 'admin_set_engines_settings', '/settings/data/engines', 'The unified engines settings (migration 10900): import (enabled, paste row cap, inbox alignment), export and print (door enabled, notify on done, retention days) and templates and forms (enabled, render preview, HTML sanitizer). Every engine is on by default, exactly as the migrated consumers behave.',
   'settings registry engines keys (10962): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["import","export","templates"]}'::jsonb, '{"control":"json","section":"data/engines","label_en":"Unified engines","label_ar":"المحركات الموحدة","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/engines","en":"Unified engines settings screen","ar":"شاشة إعدادات المحركات الموحدة"}]'::jsonb),
  ('engines.import_learning', 'engines', 'object', '{"enabled":false,"min_confirmations":2,"notify_on_learn":false,"channels":[],"label_en":"Import column-mapping learning","label_ar":"تعلّم ربط أعمدة الاستيراد"}'::jsonb, 'admin_save_setting', '/settings/registry', 'Import column-mapping learning (migration 10960): confirmed header-to-field mappings are learned per import profile and suggested back with a confidence. Off by default; notify_on_learn is off with empty central channels.',
   'settings registry engines keys (10962): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","min_confirmations","notify_on_learn","channels"]}'::jsonb, '{"control":"json","section":"data/engines","label_en":"Import column-mapping learning","label_ar":"تعلّم ربط أعمدة الاستيراد","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/engines","en":"Unified engines settings screen","ar":"شاشة إعدادات المحركات الموحدة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_engines_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 10962, 'registered', 2),
        'The unified-engines settings keys registered in the central registry (migration 10962, contract 0.15.10962).');
