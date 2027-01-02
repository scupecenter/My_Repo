-- 202701021255_report_intelligence_registry_guard: the reports.intelligence
-- settings key registered in the central registry.
-- Mirror: db/sql/202701021255_report_intelligence_registry_guard.sql
-- (kept byte-identical).
--
-- The key is seeded by 202701021254_report_intelligence_core, but 10121 sorts
-- before 9639_settings_registry in lexical migration order, so
-- settings_registry does not exist yet when it runs and the declaration
-- cannot live in it (the 9943 pattern). 9997 sorts after 9639. The key is
-- declared once, with the complete default its seed carries, global scope
-- only, an editor with Arabic and English labels, its owner door, its
-- screen, its audit policy and its where-used consumers. No default value
-- changes and an admin-set value is never touched (ON CONFLICT DO NOTHING).
-- No permission, role or grant change; RLS on settings_registry is
-- unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.intelligence', 'reports', 'object', '{"version": 0, "enabled": false, "evm": {"spi_warn": 0.9, "spi_crit": 0.8, "cpi_warn": 0.9, "cpi_crit": 0.8}, "s_curve_points": 12, "snapshot_retention_days": 365}'::jsonb, 'admin_set_reports_intelligence', '/settings/registry', 'Report Center intelligence core (migration 10121): EVM thresholds, S-curve sampling and snapshot retention. OFF by default.', 'report intelligence core (10121): key seeded by that migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","evm","s_curve_points","snapshot_retention_days"]}'::jsonb, '{"control":"json","section":"reports/intelligence","label_en":"Report intelligence","label_ar":"ذكاء التقارير","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/reports/intelligence/settings","en":"Report intelligence settings","ar":"إعدادات ذكاء التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_intelligence_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9997, 'registered', 1),
        'The reports.intelligence settings key registered in the central registry (migration 9997).');
