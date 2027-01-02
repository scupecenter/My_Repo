-- 9944_settings_system_registry_guard (contract 0.15.10182): the settings.system key
-- declared in the central registry on a fresh install.
-- Mirror: db/sql/9944_settings_system_registry_guard.sql (kept byte-identical).
--
-- 10182_settings_system declares `settings.system` on an existing install, but in lexical
-- migration order 10182 runs before the registry itself (9639), so on a fresh install its
-- guarded insert is skipped and this guard (9953 pattern) declares the key once the registry
-- exists. Same row, same default; ON CONFLICT keeps whichever declaration landed first. No
-- default value changes and an admin-set value is never touched. No permission, role or
-- grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('settings.system', 'settings', 'object', '{"notify": {"enabled": false, "channel": "in_app", "sensitive": ["security", "identity", "mail-policy", "retention", "pmo"]}, "version": 0}'::jsonb, 'admin_set_settings_system', '/settings/data/system', 'The settings of the Settings (migration 10182): the sensitive-change notification - on or off (off by default), the channel (in_app or email) and the sensitive categories (security, identity, mail-policy, retention, pmo; all by default). A change to a sensitive key notifies the System Admins through the central notifications path.', 'settings system (10182): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["notify","version"]}'::jsonb, '{"control":"json","section":"data/system","label_en":"Settings system","label_ar":"نظام الإعدادات","order":100}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/system","en":"Settings system screen","ar":"شاشة نظام الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_system_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9944, 'registered', 1),
        'The settings.system key declared in the central registry (migration 9944, contract 0.15.10182).');
