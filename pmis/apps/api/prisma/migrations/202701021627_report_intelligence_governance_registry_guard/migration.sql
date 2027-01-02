-- 202701021627_report_intelligence_governance_registry_guard: the
-- reports.intelligence_governance settings key registered in the central
-- registry.
-- Mirror: db/sql/202701021627_report_intelligence_governance_registry_guard.sql
-- (kept byte-identical).
--
-- The key is seeded by 202701021625_report_intelligence_governance, but 10122 sorts
-- before 9639_settings_registry in lexical migration order, so
-- settings_registry does not exist yet when it runs and the declaration
-- cannot live in it (the 9943 pattern). 9990 sorts after 9639. The key is
-- declared once, with the complete default its seed carries, global scope
-- only, an editor with Arabic and English labels, its owner door, its
-- screen, its audit policy and its where-used consumers. No default value
-- changes and an admin-set value is never touched (ON CONFLICT DO NOTHING).
-- No permission, role or grant change; RLS on settings_registry is
-- unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.intelligence_governance', 'reports', 'object', '{"version": 0, "enabled": false, "risk": {"exposure_warn": 100, "exposure_crit": 200, "top_n": 10, "trend_weeks": 12}, "benefits": {"realization_warn": 50, "review_due_days": 30}, "gates": {"due_days": 30}, "resources": {"load_warn": 85, "load_crit": 100, "forecast_horizon_weeks": 12}, "snapshot_retention_days": 365}'::jsonb, 'admin_set_reports_intelligence_governance', '/settings/registry', 'Report Center intelligence governance (migration 10122): risk exposure thresholds, benefits realization warning and review window, gate window, resource load thresholds and forecast horizon, snapshot retention. OFF by default.', 'report intelligence governance (10122): key seeded by that migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","risk","benefits","gates","resources","snapshot_retention_days"]}'::jsonb, '{"control":"json","section":"reports/intelligence-governance","label_en":"Report intelligence governance","label_ar":"حوكمة ذكاء التقارير","order":112}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"api","route":"/reports/governance/settings","en":"Report governance settings","ar":"إعدادات حوكمة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_intelligence_governance_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9990, 'registered', 1),
        'The reports.intelligence_governance settings key registered in the central registry (migration 9990).');
