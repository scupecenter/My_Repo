-- 9944_pmi_communications_registry_guard (contract 0.15.9944): the PMI/PRINCE2
-- communications settings key registered in the central registry.
-- Mirror: db/sql/9944_pmi_communications_registry_guard.sql (kept byte-identical).
--
-- Migration 12112 seeds notifications.pmi_communications with its own
-- cfg/state/admin setter and guard triggers, but carries no settings_registry
-- declaration, so the completeness check flags it in in_settings_missing. The
-- declaration cannot live in 12112 itself: migration folders run in name
-- order, so a 1xxxx number replays before 9639 creates settings_registry and
-- 9640 adds the declaration columns. The number 9944 is free and keeps lexical
-- order after 9640. The key is declared once with the exact default migration
-- 12112 seeds (off by default, in-app only), global scope only (the readers
-- read the settings table), owner door
-- admin_set_notifications_pmi_communications, its Notifications settings
-- screen, an editor with Arabic and English labels, its audit policy (the
-- setter already needs a reason and If-Match) and its where-used consumers.
-- No default value changes and an admin-set value is never touched. No
-- permission, role or grant change. Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('notifications.pmi_communications', 'notifications', 'object', '{"enabled":false,"channels":["in_app"],"cadence_days":{"manage_closely":7,"keep_satisfied":14,"keep_informed":14,"monitor":30},"ack_required_quadrants":["manage_closely"],"escalation_sla_hours":48,"quiet_hours_respected":true,"fatigue_cap_per_day":10,"connect_thread_enabled":false,"ask_context_enabled":false,"mobile_enabled":false,"initiation":{"enabled":true,"plan_required":true,"min_stakeholders":1,"require_stakeholder_owner":true,"require_manage_closely_ack":true,"ai_draft_enabled":false,"notify_on_blocked":true}}'::jsonb, 'admin_set_notifications_pmi_communications', '/settings/notifications', 'PMI/PRINCE2 communications and stakeholder engagement (migration 12112): channels, cadence per stakeholder quadrant, acknowledgement, escalation SLA, quiet hours and fatigue cap; off by default. Changed only through admin_set_notifications_pmi_communications.', 'pmi communications registry guard (9944): key seeded by migration 12112, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","channels","cadence_days","ack_required_quadrants","escalation_sla_hours","quiet_hours_respected","fatigue_cap_per_day","connect_thread_enabled","ask_context_enabled","mobile_enabled","initiation"]}'::jsonb, '{"control":"json","section":"notifications","label_en":"PMI communications and stakeholder engagement","label_ar":"اتصالات PMI وإشراك أصحاب المصلحة","order":1}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/notifications","en":"Notifications settings: PMI communications","ar":"إعدادات الإشعارات: اتصالات PMI"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
