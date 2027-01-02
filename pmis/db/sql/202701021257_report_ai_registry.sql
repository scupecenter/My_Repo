-- 202701021257_report_ai_registry: register the guarded reports.ai settings key
-- (migration 1670) in the central settings registry (9639), after the
-- registry table exists in lexicographic migration order. Default is the
-- seeded value; owner door is admin_set_report_ai_config; no value changes.
-- Mirror: db/sql/202701021257_report_ai_registry.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('reports.ai', 'reports', 'object', '{"kill_switch":false,"require_confirmation":true,"summary_max_chars":4000,"anomaly_bands":{}}'::jsonb, 'admin_set_report_ai_config', '/settings/registry', 'Report AI controls (migration 1670): kill switch, human confirmation before sending, summary length, anomaly bands.', 'report AI registry (9690): guarded key declared with its seed default', now(), ARRAY['global'], '{"required_keys":["kill_switch","require_confirmation"]}'::jsonb, '{"control":"json","section":"data/registry","label_en":"Report AI settings","label_ar":"إعدادات ذكاء التقارير","order":114}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/reports/center","en":"Report Center AI panel","ar":"لوحة ذكاء مركز التقارير"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('report_ai_registry_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9690, 'keys', ARRAY['reports.ai']),
        'Report AI guarded settings key registered (migration 9690).');
