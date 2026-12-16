-- 9935_report_governance_registry_guard: the report governance settings keys
-- registered in the central registry.
-- Mirror: db/sql/9935_report_governance_registry_guard.sql (kept byte-identical).
--
-- The keys are seeded by 10321_report_source_governance (reports.source_index) and
-- 11711_report_governance (reports.governance), but those numbers sort before
-- 9639_settings_registry in lexical migration order, so settings_registry does not
-- exist yet when they run and the declaration cannot live in them (the 9940 pattern).
-- Renumbered 9943 -> 9935 on 2026-12-16: 9943 was carried by three migrations on main and is kept by
-- 9943_report_calendar_registry_guard; 9935 was free and keeps lexical migration order after 9639.
-- Each key is declared once, with the complete default its seed carries, global
-- scope only, an editor with Arabic and English labels, its owner door, its
-- screen, its audit policy and its where-used consumers. No default value changes
-- and an admin-set value is never touched (ON CONFLICT DO NOTHING). No permission,
-- role or grant change; RLS on settings_registry is unchanged (9639).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.source_index', 'reports', 'object', '{"show_row_count": true, "show_last_updated": true, "show_quality": true, "stale_days": 30, "certification_duration_days": 180, "certification_review_warning_days": 14, "certifier_role": "reports_certifier"}'::jsonb, 'admin_set_report_source_index', '/settings/data/report-library', 'Report source index governance (migration 10321): freshness, quality, certification term and certifier role.',
   'report source governance (10321): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["show_row_count","stale_days","certification_duration_days"]}'::jsonb, '{"control":"json","section":"data/report-library","label_en":"Report source index","label_ar":"فهرس مصادر التقارير","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.governance', 'reports', 'object', '{"versioning_enabled":true,"approval_required":false,"separation_of_duties":false,"require_approved_for_certification":false,"max_versions_per_report":50,"quality_monitor_enabled":true,"quality_history_days":365,"quality_flap_changes":3,"quality_stale_warning_days":30}'::jsonb, 'admin_set_reports_governance', '/settings/data/report-library', 'Report governance (migration 11711): definition versioning, approval workflow, certification gate and quality monitor.',
   'report governance (11711): key seeded by this migration, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["versioning_enabled","approval_required","quality_monitor_enabled"]}'::jsonb, '{"control":"json","section":"data/report-library","label_en":"Report governance","label_ar":"حوكمة التقارير","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/report-library","en":"Report library settings","ar":"إعدادات مكتبة التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_governance_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9935, 'registered', 2),
        'The report governance settings keys registered in the central registry (migration 9935).');
