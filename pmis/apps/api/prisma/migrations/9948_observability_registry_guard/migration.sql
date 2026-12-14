-- 9948_observability_registry_guard (#3422): data-reset classification for the
-- api_perf tables and central settings-registry declarations for the three
-- observability keys this carrier seeds. Lexical migration order puts 11987
-- before 9113 (client_error_alerts anchor) and before 9639 (settings_registry),
-- so these two registrations live here, after both. Mirror:
-- Renumbered from 9943: that number is kept by
-- report_calendar_registry_guard (9945-9947 are the AI write guards);
-- one number, one migration
-- (migration-reservations.md). Idempotent. Mirror:
-- db/sql/9948_observability_registry_guard.sql (kept byte-identical).
-- No default value changes; admin-set values are never touched. No permission,
-- role or grant change. Notifications stay central (notify_emit).

SELECT set_config('app.region_ids', '*', true);

-- Data reset coverage: KEEP (operational evidence; samples purged by their
-- own retention job, open alerts never deleted), next to client_error_alerts.
-- data_reset_plan() is patched in place, never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''api_perf_samples''' IN def) = 0 THEN
    IF position('''client_error_alerts'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor client_error_alerts was not found'; END IF;
    EXECUTE replace(def, '''client_error_alerts'',', '''client_error_alerts'', ''api_perf_samples'', ''api_perf_alerts'',');
  END IF;
END $$;

-- Central settings registry (9639): declare the three observability keys this
-- carrier seeds (9113/9372, 9373, 11987) once, with their complete seed
-- defaults, global scope only, owner doors, screens, audit policy and
-- where-used consumers. No default value changes; admin-set values untouched.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('observability.api_perf', 'observability', 'object', '{"enabled": true, "sample_rate_percent": 10, "retention_days": 30, "flush_interval_seconds": 15, "max_buffer_samples": 5000, "config_refresh_seconds": 30, "budget_mode": "warn", "budget_max_queries": 50, "budget_max_db_ms": 1000, "budget_max_total_ms": 3000, "nplus1_enabled": true, "nplus1_threshold": 8, "alerts_enabled": true, "alert_window_minutes": 15, "alert_min_occurrences": 3, "alert_channels": ["in_app"], "regression_enabled": true, "regression_recent_minutes": 60, "regression_baseline_hours": 24, "regression_min_samples": 30, "regression_ratio_percent": 150, "regression_min_delta_ms": 100, "regression_cooldown_minutes": 240, "excluded_routes": ["/health", "/settings/api-perf"]}'::jsonb, 'admin_set_perf_settings', '/settings/api-perf', 'API performance measurement (migration 11987): sampling, retention, query budget, N+1 detection, aggregated alerts and regression.', 'settings registry observability keys (9948): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","sample_rate_percent","retention_days","flush_interval_seconds","max_buffer_samples","config_refresh_seconds","budget_mode","budget_max_queries","budget_max_db_ms","budget_max_total_ms","nplus1_enabled","nplus1_threshold","alerts_enabled","alert_window_minutes","alert_min_occurrences","alert_channels","regression_enabled","regression_recent_minutes","regression_baseline_hours","regression_min_samples","regression_ratio_percent","regression_min_delta_ms","regression_cooldown_minutes","excluded_routes"]}'::jsonb, '{"control":"json","section":"observability","label_en":"API performance measurement","label_ar":"قياس أداء واجهة البرمجة","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/api-perf","en":"API performance settings","ar":"إعدادات أداء واجهة البرمجة"}]'::jsonb),
  ('observability.client_errors', 'observability', 'object', '{"enabled": true, "alert_threshold": 5, "alert_window_minutes": 15, "daily_quota": 60, "per_user_per_minute": 30, "per_ip_per_minute": 60, "retention_days": null, "notify_admins_on_alert": false, "escalation_enabled": false, "escalation_after_minutes": 60, "escalation_repeat_minutes": 240, "escalation_max_repeats": 3}'::jsonb, 'admin_set_client_error_settings', '/settings/client-errors', 'Client error receiver (migrations 9113, 9372, 9373): alert threshold, quotas, retention, admin notification and escalation (off by default).', 'settings registry observability keys (9948): key seeded by 9113/9372/9373, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","alert_threshold","alert_window_minutes","daily_quota","per_user_per_minute","per_ip_per_minute","retention_days","notify_admins_on_alert","escalation_enabled","escalation_after_minutes","escalation_repeat_minutes","escalation_max_repeats"]}'::jsonb, '{"control":"json","section":"observability","label_en":"Client error receiver","label_ar":"مستقبل أخطاء العميل","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/client-errors","en":"Client error settings","ar":"إعدادات أخطاء العميل"}]'::jsonb),
  ('observability.health_checks', 'observability', 'object', '{"check_storage": true, "check_migrations": true, "check_pdf": true, "check_mail": true, "check_integrity": true, "check_jobs": true, "storage_timeout_ms": 3000, "jobs_failed_window_hours": 24, "jobs_failed_threshold": 1, "integrity_unknown_degraded": false, "alert_cadence_minutes": 5, "backup_check_hours": 6, "purge_interval_hours": 24}'::jsonb, 'admin_set_health_check_settings', '/settings/system-health', 'Health check switches, thresholds and job cadences (migration 9373). Defaults preserve the former constants.', 'settings registry observability keys (9948): key seeded by 9373, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["check_storage","check_migrations","check_pdf","check_mail","check_integrity","check_jobs","storage_timeout_ms","jobs_failed_window_hours","jobs_failed_threshold","integrity_unknown_degraded","alert_cadence_minutes","backup_check_hours","purge_interval_hours"]}'::jsonb, '{"control":"json","section":"observability","label_en":"Health checks","label_ar":"فحوص السلامة","order":112}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/system-health","en":"System health settings","ar":"إعدادات سلامة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
