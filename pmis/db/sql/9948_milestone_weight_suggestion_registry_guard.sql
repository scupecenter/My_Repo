-- 9948_milestone_weight_suggestion_registry_guard (contract 0.15.9948): the milestone
-- weight suggestion settings key registered in the central registry.
-- Mirror: db/sql/9948_milestone_weight_suggestion_registry_guard.sql (byte-identical).
--
-- Migration 10570 seeds the workflow.milestone_weight_suggestion setting (the
-- auto-suggested milestone weight switches, C5-2) with its own setting JSON,
-- admin saver and audit, but carries no settings_registry declaration, so the
-- completeness check flags it in in_settings_missing and an admin cannot see it
-- in one place. The declaration cannot live in 10570 itself: migration folders
-- run in name order, so a 1xxxx number replays before 9639 creates
-- settings_registry and 9640 adds the declaration columns. The number 9948 is
-- free on main and keeps lexical order after 9640.
-- The key is declared once with the exact default migration 10570 seeds (all
-- switches on: showing advice writes nothing), global scope only (the readers
-- read the settings table), owner door admin_save_milestone_weight_suggestion,
-- its Dashboard settings screen, an editor with Arabic and English labels, its
-- audit policy (the saver already needs a reason and If-Match) and its
-- where-used consumers (Settings > Dashboard and the workflow editor).
-- No default value changes and an admin-set value is never touched. No
-- permission, role or grant change; RLS on settings_registry is unchanged
-- (9639). The suggestion stays advice only and is never applied automatically.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('workflow.milestone_weight_suggestion', 'workflow', 'object', '{"enabled":true,"show_difference":true,"warn_over_100":true,"allow_apply":true,"version":0}'::jsonb, 'admin_save_milestone_weight_suggestion', '/settings/dashboard', 'Milestone weight suggestion (C5-2, migration 10570): show the suggested weight (sum of counting task weights, advice only, never applied automatically), its difference, the over-100 warning and the explicit apply action. Default all on. Changed only through admin_save_milestone_weight_suggestion.',
   'milestone weight suggestion registry guard (9948): key seeded by migration 10570, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","show_difference","warn_over_100","allow_apply","version"]}'::jsonb, '{"control":"json","section":"screens/dashboard","label_en":"Milestone weight suggestion","label_ar":"اقتراح وزن المرحلة","order":152}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/dashboard","en":"Dashboard settings screen","ar":"شاشة إعدادات لوحة المعلومات"},{"surface":"web","route":"/admin/settings/workflow","en":"Workflow editor milestone weight","ar":"وزن المرحلة في محرر سير العمل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('milestone_weight_suggestion_registry_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9948, 'registered', 1),
        'The milestone weight suggestion settings key registered in the central registry (migration 9948, contract 0.15.9948).');
