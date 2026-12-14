-- 11615_pmo_value_control: settings for value economics, predictive early warning,
-- the explainable health index, control-tower exceptions, the infrastructure
-- readiness gate and dynamic reprioritization (P1 points 15-18 and 23; rules in
-- pmo-features/pmo-value-control.rules.ts over NPV/IRR/payback of 9922).
-- Mirror: prisma/migrations/11615_pmo_value_control/migration.sql (byte-identical).
-- One versioned document, every surface off by default; thresholds, weights, SLA
-- hours, gate requirements and the reprioritization delta are admin settings, so
-- no behaviour needs coding. RESET: configuration (KEEP).

INSERT INTO public.settings (key, value, description, updated_by, updated_at)
VALUES ('pmo.value_control',
  '{"enabled":false,"early_warning":{"enabled":false,"spi_floor":0.9,"slip_days_warn":14,"cost_overrun_pct_warn":10,"dq_score_floor":80},"health_index":{"enabled":false,"weights":{"schedule":30,"cost":25,"scope":20,"risk":15,"quality":10}},"control_tower":{"enabled":false,"ack_sla_hours":24,"escalation_hours":72,"max_escalation_level":3},"infra_readiness":{"enabled":false,"require_grid_power":true,"require_optical_fiber":true,"require_hoto":false,"allow_waiver":true},"reprioritization":{"enabled":false,"min_score_delta":5,"require_human_approval":true}}'::jsonb,
  'Value economics, early warning, health index, control tower, infra readiness gate, reprioritization (migration 11615). Off by default.',
  NULL, now())
ON CONFLICT (key) DO NOTHING;

-- Settings registry declaration (9639): the key seeded above is declared with its owner door and screen.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.value_control', 'pmo', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/data/registry', 'Value economics, early warning, health index, control tower, infra readiness gate and reprioritization, off by default (migration 11615).', 'pmo settings registry: key seeded in this migration, declared with its seed shape', now(), ARRAY['global'], '{}'::jsonb, '{"control":"json","section":"data/registry","label_en":"PMO value control","label_ar":"التحكم في القيمة","order":122}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/registry","en":"PMO value control","ar":"التحكم في القيمة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
