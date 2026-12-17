-- 9955_pmo_predictive_registry: the pmo.predictive_control settings key registered
-- in the central registry.
-- Mirror: db/sql/9955_pmo_predictive_registry.sql (kept byte-identical).
--
-- Migration 11721 seeds pmo.predictive_control (predictive warning, health index
-- and control tower, off by default) with its own settings door, but carries no
-- settings_registry declaration, so the completeness check flags it. The
-- declaration cannot live in 11721 itself: migration folders run in name order,
-- so a 1xxxx number replays before 9639 creates settings_registry. The number
-- 9955 (renumbered from 9944) keeps lexical order after 9640.
-- Declared once with the exact default 11721 seeds, global scope only, owner
-- door admin_save_pmo_predictive_settings, editor with Arabic and English
-- labels, audit policy (the setter already needs a reason and step-up) and
-- where-used consumers. No default changes; an admin-set value is never touched.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.predictive_control', 'pmo', 'object', '{"enabled":false,"forecast_weeks":4,"warn_slope_pct":5,"critical_slope_pct":15,"health_weights":{"spi":30,"risk_exposure":25,"overdue_responses":20,"exceptions":15,"freshness":10},"control_tower":{"ack_sla_hours":24,"escalation_sla_hours":72,"max_escalation_level":3,"notify_channels":["in_app","email"]}}'::jsonb,
   'admin_save_pmo_predictive_settings', '/settings/pmo-predictive', 'Predictive warning, health index and control tower (11721). Off by default.',
   'pmo predictive registry (9955): key seeded by migration 11721, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","forecast_weeks","warn_slope_pct","critical_slope_pct","health_weights","control_tower"]}'::jsonb,
   '{"control":"json","section":"pmo/predictive","label_en":"Predictive warning, health and control tower","label_ar":"الإنذار التنبؤي والصحة وبرج التحكم","order":1}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/pmo","en":"PMO predictive warning and control tower","ar":"الإنذار التنبؤي وبرج التحكم في مكتب إدارة المشاريع"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_predictive_registry_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9955, 'registered', 1),
        'The pmo.predictive_control settings key registered in the central registry (migration 9955).');
