-- 9940_data_quality_registry_guard (contract 0.15.9940): the data quality settings keys
-- registered in the central registry.
-- Mirror: db/sql/9940_data_quality_registry_guard.sql (kept byte-identical).
--
-- Main-in union: this carrier seeds data_quality.trends (10521, C5-8) and data_quality.anomaly
-- (10522, C5-9) while main merged the central settings registry (9639-9658), so the completeness
-- check flags both keys in in_settings_missing and an admin cannot see them in one place. Each key
-- is declared once with the complete default its seed carries today, every switch OFF, global
-- scope only (every reader reads the settings table), an editor with Arabic and English labels,
-- its owner door, its screen, its audit policy and its where-used consumers:
--   data_quality.trends (10521, admin_set_data_quality_trends, Settings > Data > Quality;
--   freshness, thresholds and snapshots, all OFF);
--   data_quality.anomaly (10522, admin_set_data_quality_anomaly, Settings > Data > Quality;
--   rolling-baseline anomaly detection and its notice, all OFF).
-- The number 9940 is free on main and keeps lexical migration order after 9639 creates
-- settings_registry (10521/10522 sort before it, so the declaration cannot live in them).
-- No default value changes and an admin-set value is never touched. No permission, role or grant
-- change; RLS on settings_registry is unchanged (9639). Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('data_quality.trends', 'data_quality', 'object', '{"freshness_enabled": false, "freshness_default_days": 30, "freshness_days": {}, "thresholds": {}, "threshold_warn_pct": 80, "summary_frequency": "weekly", "threshold_notify": false, "snapshot_retention_days": 365, "pmo_register_keys": [], "maintenance_mute_until": null}'::jsonb, 'admin_set_data_quality_trends', '/settings/data-quality', 'Data quality trends (migration 10521): freshness check, threshold alerts and daily trend snapshots for the Data quality board. All OFF by default.', 'data quality registry guard (9940): key seeded by 10521, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["freshness_enabled","freshness_default_days","freshness_days","thresholds","threshold_warn_pct","summary_frequency","threshold_notify","snapshot_retention_days","pmo_register_keys","maintenance_mute_until"]}'::jsonb, '{"control":"json","section":"data/quality","label_en":"Data quality trends","label_ar":"اتجاهات جودة البيانات","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/quality","en":"Data quality settings","ar":"إعدادات جودة البيانات"}]'::jsonb),
  ('data_quality.anomaly', 'data_quality', 'object', '{"enabled": false, "sensitivity": {}, "default_sensitivity": 2.5, "notify": false, "maintenance_until": null, "min_history_days": 14, "baseline_days": 30}'::jsonb, 'admin_set_data_quality_anomaly', '/settings/data-quality', 'Data quality anomaly detection (migration 10522): rolling baseline over the daily snapshots, per-check sensitivity, maintenance mute and the anomaly notice. All OFF by default.', 'data quality registry guard (9940): key seeded by 10522, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","sensitivity","default_sensitivity","notify","maintenance_until","min_history_days","baseline_days"]}'::jsonb, '{"control":"json","section":"data/quality","label_en":"Data quality anomaly detection","label_ar":"كشف شذوذ جودة البيانات","order":101}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/quality","en":"Data quality settings","ar":"إعدادات جودة البيانات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9940, 'registered', 2),
        'The data quality settings keys registered in the central registry (migration 9940, contract 0.15.9940).');
