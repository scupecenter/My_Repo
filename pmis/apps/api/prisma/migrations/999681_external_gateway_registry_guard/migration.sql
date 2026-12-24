-- 999681_external_gateway_registry_guard (contractors/vendors gateway carrier 1): late binding
-- for migration 12708. 12708 replays before 9639 (settings registry) in lexicographic
-- migration order, so its security.external_gateway declaration is bound here, after the
-- registry exists, with the complete seed default 12708 carries. 999681 is free on main and in
-- this registry and sorts after 9639 and before the 9997 policy sweep, so the sweep and the
-- 9998 definer patch stay final. This guard defines no function or table and no policy
-- applies to PUBLIC. Mirror: db/sql/999681_external_gateway_registry_guard.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('security.external_gateway', 'security', 'object',
   '{"enabled": false, "invite_ttl_hours": 48, "default_assignment_days": 90, "max_assignment_days": 365}'::jsonb,
   'external_gateway_set_setting', '/settings/guests',
   'Contractors/vendors gateway (12708): off by default; external identities bound to a contractors-register company, short signed invitations, MFA always required, external_assignments is the only isolation source.',
   'external gateway registry guard (999681): key seeded by 12708 before the settings registry, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","invite_ttl_hours","default_assignment_days","max_assignment_days"]}'::jsonb,
   '{"control":"json","section":"security/guests","label_en":"Contractors/vendors gateway","label_ar":"بوابة المقاولين والمورّدين","order":104}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/guests","en":"Guest access and external gateway settings","ar":"إعدادات وصول الضيوف والبوابة الخارجية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'external_gateway_registry_guard_applied', 'setting', 'security.external_gateway',
        jsonb_build_object('guard', 999681),
        'Migration 999681: security.external_gateway settings-registry declaration bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'external_gateway_registry_guard_applied');
