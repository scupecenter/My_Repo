-- 9912_pmo_settings_digest_registry_guard (contract 0.15.10361): the pmo.settings_digest
-- key declared in the central registry on a fresh install.
-- Mirror: db/sql/9912_pmo_settings_digest_registry_guard.sql (kept byte-identical).
--
-- 10361_pmo_settings_digest declares `pmo.settings_digest` on an existing install, but in
-- lexical migration order 10361 runs before the registry itself (9639), so on a fresh
-- install its guarded insert is skipped and this guard (9953 pattern) declares the key once
-- the registry exists. Same row, same default; ON CONFLICT keeps whichever declaration
-- landed first. No default value changes and an admin-set value is never touched. No
-- permission, role or grant change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.settings_digest', 'pmo', 'object', '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb, 'admin_save_setting', '/dashboard/pmo-settings-digest', 'Weekly summary of PMO settings changes for the portfolio board (migration 10361): the day and time, the recipients (board members), the channel (in-app or email through the central notifications path) and the per-member opt-outs. Off by default.', 'pmo settings digest (10361): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","day","time","channel","recipients","unsubscribed"]}'::jsonb, '{"control":"json","section":"data/system","label_en":"PMO settings digest","label_ar":"ملخص إعدادات مكتب إدارة المشاريع","order":101}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb, '[{"surface":"web","route":"/dashboard/pmo-settings-digest","en":"PMO settings digest screen","ar":"شاشة ملخص إعدادات مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_digest_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9912, 'registered', 1),
        'The pmo.settings_digest key declared in the central registry (migration 9912, contract 0.15.10361).');
