-- 99983_calls_registry_guard (carrier #4267): late binding for migration 8064.
-- Mirror: db/sql/99983_calls_registry_guard.sql (kept byte-identical).
-- 8064 replays before 9639 (settings registry) in lexicographic migration
-- order, so on a fresh install its guarded settings_registry insert for
-- calls.features is skipped and the key is seeded in settings without a
-- registry declaration (the completeness gate flags it). Declared here, after
-- the registry exists, with the 8064 seed default; no value change and an
-- admin-set value is untouched. This guard defines no function or table and
-- no policy applies to PUBLIC, so the 9997 policy sweep and the 9998 definer
-- patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('calls.features', 'connect', 'object', '{"enabled": false}'::jsonb, 'admin_set_calls_features', '/settings/connect/calls', 'Voice, video and group calls in Connect over LiveKit (migration 8064). Off by default.',
   'calls registry guard (99983): key seeded by 8064 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"connect/calls","label_en":"Calls","label_ar":"المكالمات","order":113}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/calls","en":"Calls settings screen","ar":"شاشة إعدادات المكالمات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'calls_registry_guard_applied', 'setting', 'calls.features',
        jsonb_build_object('guard', 99995),
        'Migration 99983: settings-registry declaration for the 8064 calls.features key bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'calls_registry_guard_applied');
