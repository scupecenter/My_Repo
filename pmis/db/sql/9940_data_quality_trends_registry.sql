-- 9940_data_quality_trends_registry (contract 0.15.9940): the Data quality trends settings key
-- registered in the central registry.
-- Mirror: db/sql/9940_data_quality_trends_registry.sql (kept byte-identical).
--
-- Migration 10521 seeds the data_quality.trends setting (freshness check, threshold alerts and
-- daily trend snapshots, C5-8) with its own normalize/cfg/state/admin setter and guard triggers,
-- but carries no settings_registry declaration, so the completeness check flags it in
-- in_settings_missing and an admin cannot see it in one place. The declaration cannot live in
-- 10521 itself: migration folders run in name order, so a 1xxxx number replays before 9639
-- creates settings_registry and 9640 adds the declaration columns. The number 9940 is free on
-- main (the last registry migration there is 9939) and keeps lexical order after 9640.
-- The key is declared once with the exact default migration 10521 seeds, global scope only (the
-- readers read the settings table), owner door admin_set_data_quality_trends, its Data quality
-- screen, an editor with Arabic and English labels, its audit policy (the setter already needs
-- a reason and step-up) and its where-used consumers (Settings > Data > Quality and the Data
-- quality report). Freshness and threshold notification stay OFF by default.
-- No default value changes and an admin-set value is never touched. No permission, role or
-- grant change; RLS on settings_registry is unchanged (9639). Threshold alerts notify through
-- the central notifications unit only and stay off.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('data_quality.trends', 'data_quality', 'object', '{"freshness_enabled": false, "freshness_default_days": 30, "freshness_days": {}, "thresholds": {}, "threshold_warn_pct": 80, "summary_frequency": "weekly", "threshold_notify": false, "snapshot_retention_days": 365, "pmo_register_keys": [], "maintenance_mute_until": null}'::jsonb, 'admin_set_data_quality_trends', '/settings/data-quality', 'Data quality trends (migration 10521): the register freshness check (off by default, 30 days unless a register carries its own), the per-check thresholds with a warning at 80% and one alert per check per day, the daily trend snapshots (365-day retention) and the PMO register keys. Changed only through admin_set_data_quality_trends.',
   'data quality trends registry (9940): key seeded by migration 10521, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["freshness_enabled","freshness_default_days","freshness_days","thresholds","threshold_warn_pct","summary_frequency","threshold_notify","snapshot_retention_days","pmo_register_keys","maintenance_mute_until"]}'::jsonb, '{"control":"json","section":"data/quality","label_en":"Data quality trends","label_ar":"اتجاهات جودة البيانات","order":1}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/quality","en":"Data quality settings: trends","ar":"إعدادات جودة البيانات: الاتجاهات"},{"surface":"web","route":"/admin/settings/data/registry","en":"Settings registry","ar":"سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('data_quality_trends_registry_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9940, 'registered', 1),
        'The Data quality trends settings key registered in the central registry (migration 9940, contract 0.15.9940).');
