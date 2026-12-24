-- 999661_external_monitoring_registry_guard: the central settings registry
-- declaration for observability.external_monitoring (seeded by 12621,
-- ARCH46-21) and the data-reset KEEP classification of the external
-- monitoring state and delivery rows. Migration 12621 replays before 9639
-- creates settings_registry in lexicographic order on a fresh install, so
-- the declaration cannot live in 12621 itself (the 9983/9987/9992 guard
-- pattern). Renumbered from 99966 on 2026-12-25 (item 33): 99966 keeper
-- is m365_files_sharepoint_onedrive on main; 999661 verified free on main,
-- in the main registry and among carriers active since 2026-12-23.
-- 999661 sorts after 9639/9640 and after 9113, before the 9997 policy
-- sweep and the 9998 definer patch in lexicographic order, and defines no
-- function, table or policy, so the 9997 policy sweep and the 9998 definer
-- patch stay final in substance. Mirror:
-- db/sql/999661_external_monitoring_registry_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('observability.external_monitoring', 'observability', 'object',
   '{"enabled": false, "heartbeat_interval_minutes": 5, "failure_threshold": 3, "alert_cooldown_minutes": 60, "escalation_after_minutes": 60, "escalation_repeat_minutes": 240, "escalation_max_repeats": 3, "retention_days": 90, "timeout_ms": 5000, "alert_on_recovery": true, "include_health_words": true, "heartbeat_url_enc": null, "alert_url_enc": null}'::jsonb,
   'admin_set_external_monitor_settings', '/settings/system-health',
   'External independent monitoring (12621): sealed heartbeat/alert URLs, threshold, cooldown, escalation, retention. Off by default; activation is data-only.',
   'ARCH46-21 (12621), declared in guard 999661', now(), ARRAY['global'],
   '{"required_keys":["enabled","heartbeat_interval_minutes","failure_threshold","alert_cooldown_minutes","escalation_after_minutes","escalation_repeat_minutes","escalation_max_repeats","retention_days","timeout_ms","alert_on_recovery","include_health_words","heartbeat_url_enc","alert_url_enc"]}'::jsonb,
   '{"control":"json","section":"observability","label_en":"External monitoring","label_ar":"المراقبة الخارجية","order":113}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/system-health","en":"System health settings","ar":"إعدادات سلامة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152 pattern, as 9992): the monitoring state and the
-- delivery history are operational evidence (KEEP, like client_error_alerts
-- of 9113); the delivery rows are purged by their own retention job. A KEEP
-- table needs no delete order, but the reset role needs SELECT and UPDATE
-- on it (0152 coverage check). Idempotent: a table already in the plan is
-- left alone.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['external_monitor_state', 'external_monitor_pings'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF to_regclass('public.' || t) IS NOT NULL AND position(quote_literal(t) IN def) = 0 THEN
      IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
      EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ' || quote_literal(t));
    END IF;
  END LOOP;
END $$;

GRANT SELECT, UPDATE ON public.external_monitor_state, public.external_monitor_pings TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_monitoring_registry_guard_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999661, 'registered', 1,
    'keep', jsonb_build_array('external_monitor_state', 'external_monitor_pings')),
  'The external monitoring settings key registered in the central registry and its state/delivery rows classified KEEP in the data reset plan (migration 999661, ARCH46-21).');
