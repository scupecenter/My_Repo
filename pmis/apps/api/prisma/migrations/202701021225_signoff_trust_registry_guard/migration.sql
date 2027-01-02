-- 202701021225_signoff_trust_registry_guard: registry declarations for docs.signoff and trust.settings.
-- Mirror: db/sql/202701021225_signoff_trust_registry_guard.sql (kept byte-identical).
--
-- Migrations 1453 and 12316 seed docs.signoff and trust.settings but replay before the settings
-- registry (9639) in lexicographic order, so their declarations are guarded there and made here,
-- once with each seed default, owner door, screen and consumers. No value change.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('docs.signoff', 'documents', 'object', '{"version": 0, "enabled": false, "steps": 2, "corner": "bottom_right", "page": "last"}'::jsonb, 'admin_save_signoff_settings', '/settings/documents/signoff', 'Document sign-off (migration 1453): enabled, steps, stamp corner and page. Off by default; nobody can sign while disabled.',
   'document signoff (1453): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled","steps","corner","page"]}'::jsonb, '{"control":"json","section":"documents/signoff","label_en":"Document sign-off","label_ar":"توقيع المستندات","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/documents/signoff","en":"Document sign-off settings screen","ar":"شاشة إعدادات توقيع المستندات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('trust.settings', 'documents', 'object', '{"version": 0, "enabled": false, "evidence_retention_days": 3650, "anchor_period_days": 1, "verify_public": false, "channels": {"in_app": true, "email": false}, "exception_max_days": 30}'::jsonb, 'admin_save_trust_settings', '/settings/documents/signoff', 'Trust core settings (migration 12316): evidence retention and anchoring, public verification, notification channels, exception bound. Off by default.',
   'trust core (12316): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"documents/signoff","label_en":"Trust settings","label_ar":"إعدادات الثقة","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/documents/signoff","en":"Document sign-off and trust settings screen","ar":"شاشة إعدادات توقيع المستندات والثقة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('signoff_trust_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('settings', jsonb_build_array('docs.signoff', 'trust.settings')),
        'Registry declarations for docs.signoff (1453) and trust.settings (12316) (migration 99994).');
