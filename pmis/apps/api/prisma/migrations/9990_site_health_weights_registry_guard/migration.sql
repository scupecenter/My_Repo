-- 9990_site_health_weights_registry_guard: registry declaration for dashboard.site_health_weights.
-- Mirror: db/sql/9990_site_health_weights_registry_guard.sql (kept byte-identical).
--
-- Migration 0884 seeds dashboard.site_health_weights and its guarded writer
-- admin_save_site_health_weights, but 0884 replays before the settings registry (9639) in
-- lexicographic order, so the key was never declared and the registry completeness check flags it
-- in in_settings_missing. Declared once here with its seed default, global scope, editor labels,
-- owner door, screen, audit policy and consumers. No value change; an admin-set value is untouched.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('dashboard.site_health_weights', 'dashboard', 'object', '{"tasks":40,"docs":20,"snags":25,"delay":15,"version":0}'::jsonb, 'admin_save_site_health_weights', '/settings/dashboard', 'Site health score weights (migration 0884): how much tasks, documents, snags and delay count in the site health score.',
   'settings registry guard (9990): key seeded by 0884 before the registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["tasks","docs","snags","delay","version"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Site health weights","label_ar":"أوزان صحة الموقع","order":160}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_health_weights_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'dashboard.site_health_weights'),
        'Registry declaration for dashboard.site_health_weights seeded by 0884 (migration 9990).');
