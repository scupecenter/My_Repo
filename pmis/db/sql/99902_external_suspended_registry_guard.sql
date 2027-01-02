-- 99902_external_suspended_registry_guard (contract 0.15.99902): the external kill switch
-- settings key registered in the central registry.
-- Mirror: db/sql/99902_external_suspended_registry_guard.sql (kept byte-identical).
--
-- Migration 7225 seeds integrations.external_suspended = {suspended, version} (default
-- suspended false) but replays before 9639 creates settings_registry in lexical order, so
-- the declaration lives here, after both, and the completeness check stays empty. The key
-- is declared once with its exact seed default, global scope only (every reader reads the
-- settings table), its owner door admin_save_external_suspended (System Admin only, reason
-- and If-Match, audited external_suspended_update), its App Marketplace screen, Arabic and
-- English editor labels, its audit policy and its where-used consumer. While suspended,
-- outbound_enabled_now() is false and the weather due/forecast doors return no rows; the
-- OCR pass is local and is not gated. No default value changes and an admin-set value is
-- never touched. No permission, role or grant change; RLS on settings_registry is
-- unchanged (9639). Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('integrations.external_suspended', 'integrations', 'object', '{"suspended": false, "version": 0}'::jsonb, 'admin_save_external_suspended', '/settings/marketplace', 'FT-32: global external kill switch (migration 7225). While suspended, the outbound and weather gates are suspended. System Admin only. Default false.', 'external suspended registry guard (99902): key seeded by 7225, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["suspended","version"]}'::jsonb, '{"control":"json","section":"screens/marketplace","label_en":"External kill switch","label_ar":"مفتاح إيقاف الخدمات الخارجية","order":130}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/marketplace","en":"App Marketplace","ar":"سوق التطبيقات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_suspended_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99902, 'registered', 1),
        'The external kill switch settings key registered in the central registry (migration 99902, contract 0.15.99902).');
