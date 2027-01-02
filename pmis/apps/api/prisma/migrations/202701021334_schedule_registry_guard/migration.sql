-- 202701021334_schedule_registry_guard: the central settings_registry declaration
-- for integrations.schedule (MS Project / Primavera P6, package 36).
-- Migration 9622 replays before 9639 creates settings_registry in
-- lexicographic order on a fresh install, so the declaration cannot live in
-- 9622 itself (the 999661 guard pattern). The kind itself stays in
-- ext_integration_settings (OFF by default, sealed api_token/webhook_secret,
-- never returned); this row declares it in the one registry with its screen,
-- owner door, audit policy and consumers. No value change: an admin-set
-- configuration is untouched. Defines no function, table or policy, so the
-- 9997 policy sweep and 9998 definer patch stay final.
-- Mirror: db/sql/202701021334_schedule_registry_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('integrations.schedule', 'integrations', 'object',
   '{"enabled": false, "schedule_provider": null, "project_key": null, "base_url": null, "file_format": null, "direction": "two_way", "sync_interval_minutes": 60, "evm_in_export": true, "conflict_policy": "manual", "page_size": 100, "webhook_enabled": false, "delete_propagation": false}'::jsonb,
   'ext_setting_save', '/settings/integrations/external/schedule',
   'MS Project / Primavera P6 schedule sync (9622): provider, project key, file format, direction, interval, EVM export and conflict policy. Off by default; api_token and webhook_secret are sealed in ext_integration_settings and never returned; activation is data-only from the screen after a fingerprint-bound connection test.',
   'package 36 (9622), declared in guard 999662', now(), ARRAY['global'],
   '{"required_keys":["enabled","direction","sync_interval_minutes","conflict_policy"]}'::jsonb,
   '{"control":"json","section":"integrations","label_en":"Schedule sync (MS Project / P6)","label_ar":"مزامنة الجدول الزمني (MS Project / P6)","order":114}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/integrations/external/schedule","en":"Schedule sync settings","ar":"إعدادات مزامنة الجدول الزمني"},{"surface":"mobile","route":"connectmobile/schedule","en":"Schedule sync summary","ar":"ملخص مزامنة الجدول الزمني"},{"surface":"report","route":"report-center/schedule_sync","en":"Schedule sync runs report","ar":"تقرير تشغيلات مزامنة الجدول الزمني"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('schedule_registry_guard_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999662, 'registered', 1, 'key', 'integrations.schedule',
    'enabled_by_default', false),
  'The schedule sync settings key declared in the central settings_registry (migration 999662, package 36).');
