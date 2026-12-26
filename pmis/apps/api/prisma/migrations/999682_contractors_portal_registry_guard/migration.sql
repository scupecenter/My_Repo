-- 999682_contractors_portal_registry_guard (contractors/vendors portal workspace
-- carrier 2): late binding for migration 12730. 12730 replays before 9639
-- (settings registry) in lexicographic migration order, so its
-- contractors_portal declaration is bound here, after the registry exists,
-- with the complete seed default 12730 carries. 999682 is free on main and in
-- the migration registry and sorts after 9639 and before the 9997 policy
-- sweep, so the sweep and the 9998 definer patch stay final. No policy
-- applies to PUBLIC. Mirror:
-- db/sql/999682_contractors_portal_registry_guard.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('contractors_portal', 'contractors', 'object',
   '{"enabled": false, "tasks_enabled": false, "date_proposals_enabled": false, "documents_enabled": false, "related_enabled": false, "offline_enabled": false, "signed_links_enabled": false, "notify_enabled": false, "require_gps_for_photos": false, "ipc_enabled": false, "rfi_enabled": false, "submittal_enabled": false, "signed_link_ttl_minutes": 15, "max_tasks": 500}'::jsonb,
   'admin_save_setting', '/admin/settings/contractors',
   'Contractors/vendors portal workspace switches, signed-link TTL and task cap; all off until a System Admin activates the portal and each feature (12730).',
   'contractors portal registry guard (999682): key seeded by 12730 before the settings registry, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","tasks_enabled","date_proposals_enabled","documents_enabled","related_enabled","offline_enabled","signed_links_enabled","notify_enabled","require_gps_for_photos","ipc_enabled","rfi_enabled","submittal_enabled","signed_link_ttl_minutes","max_tasks"]}'::jsonb,
   '{"control":"json","section":"contractors/portal","label_en":"Contractors/vendors portal workspace","label_ar":"مساحة عمل بوابة المقاولين والمورّدين","order":120}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/contractors","en":"Contractors/vendors portal workspace settings","ar":"إعدادات مساحة عمل بوابة المقاولين والمورّدين"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET group_name = EXCLUDED.group_name, kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value, owner_door = EXCLUDED.owner_door,
  screen = EXCLUDED.screen, description = EXCLUDED.description, source = EXCLUDED.source,
  scopes = EXCLUDED.scopes, validation = EXCLUDED.validation, editor = EXCLUDED.editor,
  audit_policy = EXCLUDED.audit_policy, consumers = EXCLUDED.consumers, updated_at = now();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'contractors_portal_registry_guard_applied', 'setting', 'contractors_portal',
        jsonb_build_object('guard', 999682),
        'Migration 999682: contractors_portal settings-registry declaration bound after the registry exists.'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'contractors_portal_registry_guard_applied');
