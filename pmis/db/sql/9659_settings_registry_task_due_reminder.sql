-- 9659_settings_registry_task_due_reminder: declare the tasks.due_reminder setting (seeded by
-- migration 9629) in the central settings registry (9639), so the completeness check passes and an
-- admin can see and edit it in one place. Numbered after 9658 so the registry table exists when
-- this applies. Mirror: db/sql/9659_settings_registry_task_due_reminder.sql (kept byte-identical).
--
-- The reminder stays OFF by default: enabled false, lead_days [3, 1, 0], overdue true, exactly the
-- 9629 seed. No default value changes and an admin-set value is never touched. No permission, role
-- or grant change; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('tasks.due_reminder', 'tasks', 'object', '{"enabled": false, "lead_days": [3, 1, 0], "overdue": true}'::jsonb, 'admin_save_setting', '/settings/registry', 'Task due reminder (migration 9629): direct due/overdue notice to the task holder. OFF by default; enabled, lead_days and overdue are edited by a System Admin.',
   'settings registry task due reminder (9659): key seeded by 9629, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","lead_days","overdue"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Task due reminder","label_ar":"تذكير موعد استحقاق المهمة","order":140}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_task_due_reminder_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9659, 'registered', 1),
        'The tasks.due_reminder setting registered in the central registry (migration 9659).');
