-- 9658_settings_registry_automation_keys (contract 0.15.9658): the automation settings keys
-- registered in the central registry.
-- Mirror: db/sql/9658_settings_registry_automation_keys.sql (kept byte-identical).
--
-- Main-in union: the automation carrier (#3471) seeds automation.orchestration (4297) and
-- automation.governance (10930) while main merged the central settings registry (9639-9657), so
-- the completeness check would flag both keys in in_settings_missing and an admin could not see
-- them in one place. Each key is declared once with the complete default its seed carries today,
-- every switch OFF, global scope only (every reader reads the settings table), an editor with
-- Arabic and English labels, its owner door, its screen, its audit policy and its where-used
-- consumers:
--   automation.orchestration (4297, admin_set_automation_orchestration_settings,
--   Settings > Alerts > Automation flows; master + per-action + event intake + outbox, all OFF);
--   automation.governance (10930, admin_set_governance_automation_settings,
--   Settings > Alerts > Automation flows; the five governance automations, all OFF).
-- The number 9658 keeps lexical migration order after 9639 creates settings_registry.
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change; RLS on settings_registry is unchanged (9639). Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('automation.orchestration', 'automation', 'object', '{"enabled": false, "assign": false, "transition": false, "create": false, "fill": false, "comment": false, "escalate": false, "email": false, "webhook": false, "event_intake": false, "outbox": false, "outbox_max_attempts": 5, "outbox_retry_minutes": 15, "outbox_batch": 100, "version": 0}'::jsonb, 'admin_set_automation_orchestration_settings', '/settings/alerts/automation-flows', 'Orchestration engine (migration 4297): master and per-action switches for automation flow actions, event intake and the transactional outbox. All OFF by default.',
   'settings registry automation keys (9658): key seeded by the automation carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","assign","transition","create","fill","comment","escalate","email","webhook","event_intake","outbox","outbox_max_attempts","outbox_retry_minutes","outbox_batch","version"]}'::jsonb, '{"control":"json","section":"alerts/automation-flows","label_en":"Orchestration switches","label_ar":"مفاتيح التنسيق","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/automation-flows","en":"Automation flows screen","ar":"شاشة الأتمتة"}]'::jsonb),
  ('automation.governance', 'automation', 'object', '{"enabled":false,"notify_admins":true,"max_actions_per_run":100,"version":0,"approval":{"enabled":false,"escalate_after_days":3,"auto_approve_after_days":0,"allow_final":false,"registers":[],"max_level":9,"exclude_returned":true,"notify_ball_holder":true,"max_per_run":50},"duplicate":{"enabled":false,"min_confidence":100,"party_types":[],"max_per_run":20},"data_quality":{"enabled":false,"registers":[],"states":["entry","in_review"],"trim":true,"collapse_spaces":true,"empty_to_null":true,"lower_email":true,"max_per_run":100},"quarantine":{"enabled":false,"min_age_hours":24,"profiles":[],"allow_skipped":false,"max_per_run":100},"permission":{"enabled":false,"renew_within_days":7,"extend_days":30,"max_renewals":3,"include_assignments":true,"include_delegations":true,"exclude_system_admins":true,"max_per_run":100}}'::jsonb, 'admin_set_governance_automation_settings', '/settings/alerts/automation-flows', 'Governance automations (migration 10930): approval escalation/auto-approval, duplicate merge, data-quality repair, attachment quarantine release and permission renewal, with thresholds, allowlists and caps. All OFF by default.',
   'settings registry automation keys (9658): key seeded by the automation carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","notify_admins","max_actions_per_run","approval","duplicate","data_quality","quarantine","permission","version"]}'::jsonb, '{"control":"json","section":"alerts/automation-flows","label_en":"Governance automations","label_ar":"أتمتات الحوكمة","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/alerts/automation-flows","en":"Automation flows screen","ar":"شاشة الأتمتة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('settings_registry_automation_keys_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9658, 'registered', 2),
        'The automation settings keys registered in the central registry (migration 9658, contract 0.15.9658).');
