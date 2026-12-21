-- 9702_report_custom_registry: register the Report Center guarded settings keys
-- (reports.advanced 11710, reports.board_pack 11619, reports.custom 11720,
-- reports.from_saved_view 10980) in the central settings registry (9639).
-- Runs after 9639 in lexicographic migration order. On a fresh database
-- 11720 runs before the registry table exists; on an existing-database
-- upgrade the registry already exists and 11720 (lexicographically before
-- 9689) seeds partial rows (screen 'no screen', no scopes/validation/
-- editor/audit_policy/consumers, truncated defaults), so the upsert below
-- must overwrite the registry metadata with the complete declaration.
-- Defaults are the seeded values; owner doors are the guarded writers;
-- actual setting values are not stored here and are never touched.
-- Mirror: db/sql/9702_report_custom_registry.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.advanced', 'reports', 'object', '{"calculated_enabled":false,"max_calculated_fields":20,"compare_enabled":true,"compare_max_rows":5000,"packs_enabled":false,"max_packs_per_owner":30,"max_pack_sections":20,"layout_consistency_enabled":true,"performance_enabled":true,"performance_retention_days":180,"slow_run_ms":3000,"unused_days":90,"cache_enabled":false,"cache_ttl_seconds":300,"cache_max_rows":5000,"query_budget_ms":10000,"quality_enabled":true,"quality_null_ratio_pct":50,"quality_anomaly_pct":200,"quality_stale_minutes":1440,"consistency_block_publish":true}'::jsonb, 'admin_set_reports_advanced', '/settings/registry', 'Report advanced settings (migration 11710): calculated fields, compare, packs, layout consistency, performance, cache and quality. Calculated fields, packs and cache off by default.', 'report custom registry (9689): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["calculated_enabled","compare_enabled","quality_enabled"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Report advanced settings","label_ar":"إعدادات التقارير المتقدمة","order":110}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center advanced panel","ar":"لوحة التقارير المتقدمة في مركز التقارير"}]'::jsonb),
  ('reports.board_pack', 'reports', 'object', '{"enabled":false,"max_sections":12,"require_decisions_section":true,"require_exceptions_section":true}'::jsonb, 'admin_set_reports_board_pack', '/settings/registry', 'Board pack settings (migration 11619): assembled sections over the Report Center catalogue. Off by default.', 'report custom registry (9689): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","max_sections"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Board pack settings","label_ar":"إعدادات حزمة مجلس الإدارة","order":111}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center board pack","ar":"حزمة مجلس الإدارة في مركز التقارير"}]'::jsonb),
  ('reports.custom', 'reports', 'object', '{"custom_enabled":true,"ask_visible":true,"ask_contextual":true,"ask_position":"auto","ask_size":"standard","ask_shortcut":"ctrl+/","ask_excluded_surfaces":[],"ask_mobile_position":"bottom","max_versions":50,"max_definitions_per_owner":100,"max_rows":5000,"require_maker_checker":true,"bulk_threshold":10,"data_change_enabled":false,"share_enabled":true,"schedule_enabled":true,"export_appendix":true,"snapshot_retention_days":365,"mobile_mini_rows":20,"mobile_mini_columns":4,"citation_required":true,"qc_block_publish":true,"sensitive_fields":[]}'::jsonb, 'admin_set_reports_custom', '/settings/registry', 'Customized Reports (migration 11720): definitions, citations, Ask visibility, six separate permissions. Data-change execution off by default.', 'report custom registry (9689): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["custom_enabled","ask_visible","citation_required"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Customized Reports and Ask settings","label_ar":"إعدادات التقارير المخصصة وAsk","order":112}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center Ask and customized reports","ar":"Ask والتقارير المخصصة في مركز التقارير"}]'::jsonb),
  ('reports.from_saved_view', 'reports', 'object', '{"enabled":false,"notify_on_create":false,"channels":[],"label_en":"Report from saved view","label_ar":"تقرير من عرض محفوظ"}'::jsonb, 'admin_save_setting', '/settings/registry', 'Report from saved view (migration 10980): one-click report/template from a saved view. Off by default.', 'report custom registry (9689): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Report from saved view settings","label_ar":"إعدادات تقرير من عرض محفوظ","order":113}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center saved-view report","ar":"تقرير العرض المحفوظ في مركز التقارير"}]'::jsonb),
  ('reports.pmi', 'reports', 'object', '{"enabled":false,"templates_enabled":[],"checkpoint_cadence":"stage_gate","exception_requires_decision":true,"sustainability_requires_factor_ref":true,"dedupe_window_hours":24,"notify_channels":["in_app"],"ask_context_enabled":false,"mobile_enabled":false,"initiation_requires_quorum":true,"benefit_deviation_threshold_pct":10,"acceptance_requires_signoff":true,"sustainability_requires_business_case":true,"declaration_min_rate_pct":100,"supplier_min_coverage_pct":100}'::jsonb, 'admin_set_reports_pmi', '/settings/registry', 'PMI/PRINCE2 reporting settings (migration 12111): exception/checkpoint, official templates, sustainability report side. Off by default.', 'report custom registry (9689): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","checkpoint_cadence"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"PMI/PRINCE2 reporting settings","label_ar":"إعدادات تقارير PMI/PRINCE2","order":114}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center PMI/PRINCE2 reporting","ar":"تقارير PMI/PRINCE2 في مركز التقارير"}]'::jsonb)
ON CONFLICT (key) DO UPDATE SET
  group_name = EXCLUDED.group_name,
  kind = EXCLUDED.kind,
  default_value = EXCLUDED.default_value,
  owner_door = EXCLUDED.owner_door,
  screen = EXCLUDED.screen,
  description = EXCLUDED.description,
  source = EXCLUDED.source,
  updated_at = EXCLUDED.updated_at,
  scopes = EXCLUDED.scopes,
  validation = EXCLUDED.validation,
  editor = EXCLUDED.editor,
  audit_policy = EXCLUDED.audit_policy,
  consumers = EXCLUDED.consumers;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_custom_registry_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9689, 'keys', ARRAY['reports.advanced','reports.board_pack','reports.custom','reports.from_saved_view','reports.pmi']),
        'Report Center guarded settings keys registered (migration 9689).');
