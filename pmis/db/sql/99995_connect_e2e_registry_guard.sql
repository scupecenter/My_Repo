-- 99995_connect_e2e_registry_guard (carrier #4264): the Connect E2E settings key
-- registered in the central registry.
-- Mirror: db/sql/99995_connect_e2e_registry_guard.sql (kept byte-identical).
--
-- Migration 9631 seeds connect.features.e2e with its own guarded setting door
-- (admin_set_e2e_settings) but carries no settings_registry declaration, so the
-- completeness check flags it in in_settings_missing. The declaration cannot
-- live in 9631 itself: 9631 replays before 9639 creates settings_registry and
-- 9640 adds the declaration columns. The number 99995 is free and keeps lexical
-- order after 9640 and after 99994, before the 9999 catalogue-only migration.
-- The key is declared once with the exact default migration 9631 seeds (off by
-- default, plain threads allowed), global scope only (the readers read the
-- settings table), owner door admin_set_e2e_settings, its Settings > Connect >
-- E2E screen, an editor with Arabic and English labels, its audit policy (the
-- setter already needs a reason, step-up and If-Match) and its where-used
-- consumers. No default value changes and an admin-set value is never touched.
-- No permission, role or grant change. Notifications stay central (notify_emit).
-- It defines no function or table and no policy applies to PUBLIC, so the 9997
-- policy sweep and the 9998 definer patch stay final.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('connect.features.e2e', 'connect', 'object', '{"enabled": false, "default_for_new_threads": false, "allow_plain_threads": true}'::jsonb, 'admin_set_e2e_settings', '/settings/connect/e2e', 'End-to-end encryption for Connect one-to-one messages (migration 9631): the door, the per-conversation opt-in default and whether plain threads stay allowed. Off by default; the server stores public keys and per-device envelopes only. Changed only through admin_set_e2e_settings.', 'connect e2e registry guard (99995): key seeded by migration 9631, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","default_for_new_threads","allow_plain_threads"]}'::jsonb, '{"control":"json","section":"connect/e2e","label_en":"End-to-end encryption","label_ar":"التشفير من الطرف إلى الطرف","order":113}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/connect/e2e","en":"End-to-end encryption settings screen","ar":"شاشة إعدادات التشفير من الطرف إلى الطرف"},{"surface":"web","route":"/messages","en":"Connect messages","ar":"رسائل Connect"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
