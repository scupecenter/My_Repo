-- 9958_pmo_value_control_registry_guard: the pmo.value_control settings key
-- registered in the central registry.
-- Mirror: db/sql/9958_pmo_value_control_registry_guard.sql (kept byte-identical).
--
-- The key is seeded by 11615_pmo_value_control, but that number sorts before
-- 9639_settings_registry in lexical migration order, so settings_registry does not
-- exist yet when it runs and the declaration cannot live in it (the 9940 pattern).
-- Renumbered from 9948: that number is reserved in
-- migration-reservations.md (#3916) for observability_registry_guard;
-- 9958 is free and keeps lexical migration order after 9639.
-- The key is declared once, with the complete default its seed carries, every
-- surface OFF, global scope only, an editor with Arabic and English labels, its
-- owner door, its screen, its audit policy and its where-used consumers. No default
-- value changes and an admin-set value is never touched (ON CONFLICT DO NOTHING).
-- No permission, role or grant change; RLS on settings_registry is unchanged (9639).
-- Notifications stay central (notify_emit). RESET: configuration (KEEP).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.value_control', 'pmo', 'object', '{"enabled":false,"early_warning":{"enabled":false,"spi_floor":0.9,"slip_days_warn":14,"cost_overrun_pct_warn":10,"dq_score_floor":80},"health_index":{"enabled":false,"weights":{"schedule":30,"cost":25,"scope":20,"risk":15,"quality":10}},"control_tower":{"enabled":false,"ack_sla_hours":24,"escalation_hours":72,"max_escalation_level":3},"infra_readiness":{"enabled":false,"require_grid_power":true,"require_optical_fiber":true,"require_hoto":false,"allow_waiver":true},"reprioritization":{"enabled":false,"min_score_delta":5,"require_human_approval":true}}'::jsonb, 'admin_save_setting', '/settings/data/registry', 'Value economics, early warning, health index, control tower, infra readiness gate and reprioritization, off by default (migration 11615).', 'pmo value control registry guard (9958): key seeded by 11615, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","early_warning","health_index","control_tower","infra_readiness","reprioritization"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"PMO value control","label_ar":"التحكم في القيمة","order":122}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"PMO value control","ar":"التحكم في القيمة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_value_control_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9958, 'registered', 1),
        'The pmo.value_control settings key registered in the central registry (migration 9958).');
