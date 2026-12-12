-- 9373_health_check_settings_escalation (#3422): full settings for the health
-- checks and client-error alert escalation. Admin chooses/activates only;
-- every default equals the constant it replaces, so behaviour is unchanged
-- until an admin saves. Mirror: db/sql/9373_health_check_settings_escalation.sql
-- (kept byte-identical to the prisma migration). Verify no other open PR
-- claims 9373 at merge time (9372 in this PR followed main's 9371).
--
-- Health (setting observability.health_checks):
--   check_storage/migrations/pdf/mail/integrity/jobs  true   (a disabled check
--     answers 'disabled' and never degrades; the database word is always real)
--   storage_timeout_ms        3000  (100-30000, was S3_TIMEOUT_MS)
--   jobs_failed_window_hours  24    (1-168, was the fixed 24h of log_health)
--   jobs_failed_threshold     1     (1-1000, was "any failed job degrades")
--   integrity_unknown_degraded false (was: unknown integrity does not degrade)
--   alert_cadence_minutes     5     (1-60, was ALERT_EVERY_MS for security alerts)
--   backup_check_hours        6     (1-72, was BACKUP_CHECK_EVERY_MS)
--   purge_interval_hours      24    (1-168, was PURGE_EVERY_MS)
-- Cadences are read before every cycle, so a save applies from the next cycle
-- without a restart. health_check_cfg() is the no-session reader the public
-- health door and the job timers use (these values are not secret);
-- health_check_settings_json()/admin_set_health_check_settings() are the
-- admin doors (settings view/edit, reason, audit).
--
-- Escalation (observability.client_errors, off by default):
--   escalation_enabled false, escalation_after_minutes 60 (5-10080),
--   escalation_repeat_minutes 240 (15-10080), escalation_max_repeats 3 (0-20).
-- client_error_escalate_due() runs only as its own job; an open alert older
-- than the delay re-notifies the admins through the central notify_admins()
-- pipeline (channels/policy governed there), repeating at the interval up to
-- the maximum. Acknowledged alerts never escalate.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.health_checks',
  '{"check_storage": true, "check_migrations": true, "check_pdf": true, "check_mail": true, "check_integrity": true, "check_jobs": true, "storage_timeout_ms": 3000, "jobs_failed_window_hours": 24, "jobs_failed_threshold": 1, "integrity_unknown_degraded": false, "alert_cadence_minutes": 5, "backup_check_hours": 6, "purge_interval_hours": 24}'::jsonb,
  'Health check switches, thresholds and job cadences (9373). Changed only through admin_set_health_check_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION health_check_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'observability.health_checks';
  RETURN jsonb_build_object(
    'check_storage', coalesce((v ->> 'check_storage')::boolean, true),
    'check_migrations', coalesce((v ->> 'check_migrations')::boolean, true),
    'check_pdf', coalesce((v ->> 'check_pdf')::boolean, true),
    'check_mail', coalesce((v ->> 'check_mail')::boolean, true),
    'check_integrity', coalesce((v ->> 'check_integrity')::boolean, true),
    'check_jobs', coalesce((v ->> 'check_jobs')::boolean, true),
    'storage_timeout_ms', least(greatest(coalesce((v ->> 'storage_timeout_ms')::int, 3000), 100), 30000),
    'jobs_failed_window_hours', least(greatest(coalesce((v ->> 'jobs_failed_window_hours')::int, 24), 1), 168),
    'jobs_failed_threshold', least(greatest(coalesce((v ->> 'jobs_failed_threshold')::int, 1), 1), 1000),
    'integrity_unknown_degraded', coalesce((v ->> 'integrity_unknown_degraded')::boolean, false),
    'alert_cadence_minutes', least(greatest(coalesce((v ->> 'alert_cadence_minutes')::int, 5), 1), 60),
    'backup_check_hours', least(greatest(coalesce((v ->> 'backup_check_hours')::int, 6), 1), 72),
    'purge_interval_hours', least(greatest(coalesce((v ->> 'purge_interval_hours')::int, 24), 1), 168));
END $$;

CREATE OR REPLACE FUNCTION health_check_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.health_check_cfg() || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('settings', 'edit'));
END $$;

CREATE OR REPLACE FUNCTION admin_set_health_check_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text; k text;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid health check settings' USING ERRCODE = 'check_violation'; END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('check_storage','check_migrations','check_pdf','check_mail','check_integrity','check_jobs',
                     'storage_timeout_ms','jobs_failed_window_hours','jobs_failed_threshold',
                     'integrity_unknown_degraded','alert_cadence_minutes','backup_check_hours','purge_interval_hours');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown health check settings: %', bad USING ERRCODE = 'check_violation'; END IF;
  cur := public.health_check_cfg();
  nxt := cur;
  FOREACH k IN ARRAY ARRAY['check_storage','check_migrations','check_pdf','check_mail','check_integrity','check_jobs','integrity_unknown_degraded'] LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'boolean' THEN
        RAISE EXCEPTION 'invalid health check settings: % is true or false', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], p -> k);
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['storage_timeout_ms','jobs_failed_window_hours','jobs_failed_threshold','alert_cadence_minutes','backup_check_hours','purge_interval_hours'] LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'number' OR (p ->> k) !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'invalid health check settings: % is a whole number', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], to_jsonb((p ->> k)::int));
    END IF;
  END LOOP;
  IF (nxt ->> 'storage_timeout_ms')::int NOT BETWEEN 100 AND 30000
     OR (nxt ->> 'jobs_failed_window_hours')::int NOT BETWEEN 1 AND 168
     OR (nxt ->> 'jobs_failed_threshold')::int NOT BETWEEN 1 AND 1000
     OR (nxt ->> 'alert_cadence_minutes')::int NOT BETWEEN 1 AND 60
     OR (nxt ->> 'backup_check_hours')::int NOT BETWEEN 1 AND 72
     OR (nxt ->> 'purge_interval_hours')::int NOT BETWEEN 1 AND 168 THEN
    RAISE EXCEPTION 'invalid health check settings' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.health_checks', nxt,
    'Health check switches, thresholds and job cadences (9373). Changed only through admin_set_health_check_settings.',
    public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('health_check_settings_update', 'setting',
    'observability.health_checks', cur, nxt, btrim(p_reason));
  RETURN public.health_check_settings_json();
END $$;

-- The failed-jobs count over the configured window (the health door's jobs word).
CREATE OR REPLACE FUNCTION health_jobs_failed_count(p_window_hours integer) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::int FROM public.job_runs
   WHERE outcome = 'failed'
     AND started_at >= now() - make_interval(hours => least(greatest(coalesce(p_window_hours, 24), 1), 168))
$$;

-- Escalation state on the alert itself, so repeats survive restarts.
ALTER TABLE public.client_error_alerts
  ADD COLUMN IF NOT EXISTS escalation_count integer NOT NULL DEFAULT 0 CHECK (escalation_count >= 0),
  ADD COLUMN IF NOT EXISTS last_escalated_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_escalation_at timestamptz;

-- The client-error settings doors gain the escalation fields (9372 fields kept).
CREATE OR REPLACE FUNCTION client_error_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'unauthenticated' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'observability.client_errors';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'alert_threshold', coalesce((v ->> 'alert_threshold')::int, 5),
    'alert_window_minutes', coalesce((v ->> 'alert_window_minutes')::int, 15),
    'daily_quota', coalesce((v ->> 'daily_quota')::int, 60),
    'per_user_per_minute', coalesce((v ->> 'per_user_per_minute')::int, 30),
    'per_ip_per_minute', coalesce((v ->> 'per_ip_per_minute')::int, 60),
    'retention_days', CASE WHEN jsonb_typeof(v -> 'retention_days') = 'number' THEN (v ->> 'retention_days')::int ELSE NULL END,
    'notify_admins_on_alert', coalesce((v ->> 'notify_admins_on_alert')::boolean, false),
    'escalation_enabled', coalesce((v ->> 'escalation_enabled')::boolean, false),
    'escalation_after_minutes', coalesce((v ->> 'escalation_after_minutes')::int, 60),
    'escalation_repeat_minutes', coalesce((v ->> 'escalation_repeat_minutes')::int, 240),
    'escalation_max_repeats', coalesce((v ->> 'escalation_max_repeats')::int, 3),
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'badge_en', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'On' ELSE 'Off' END,
    'badge_ar', CASE WHEN coalesce((v ->> 'enabled')::boolean, true) THEN 'مفعّل' ELSE 'معطّل' END);
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_error_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; bad text;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid client error settings' USING ERRCODE = 'check_violation'; END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('enabled','alert_threshold','alert_window_minutes','daily_quota','per_user_per_minute','per_ip_per_minute','retention_days','notify_admins_on_alert','escalation_enabled','escalation_after_minutes','escalation_repeat_minutes','escalation_max_repeats');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown client error settings: %', bad USING ERRCODE = 'check_violation'; END IF;
  cur := public.client_error_settings_json();
  -- omitted fields keep their current values (a partial save never resets)
  nxt := jsonb_build_object(
    'enabled', coalesce((p ->> 'enabled')::boolean, (cur ->> 'enabled')::boolean),
    'alert_threshold', coalesce((p ->> 'alert_threshold')::int, (cur ->> 'alert_threshold')::int),
    'alert_window_minutes', coalesce((p ->> 'alert_window_minutes')::int, (cur ->> 'alert_window_minutes')::int),
    'daily_quota', coalesce((p ->> 'daily_quota')::int, (cur ->> 'daily_quota')::int),
    'per_user_per_minute', coalesce((p ->> 'per_user_per_minute')::int, (cur ->> 'per_user_per_minute')::int),
    'per_ip_per_minute', coalesce((p ->> 'per_ip_per_minute')::int, (cur ->> 'per_ip_per_minute')::int),
    'retention_days', CASE WHEN p ? 'retention_days' THEN (p ->> 'retention_days')::int ELSE (cur ->> 'retention_days')::int END,
    'notify_admins_on_alert', coalesce((p ->> 'notify_admins_on_alert')::boolean, (cur ->> 'notify_admins_on_alert')::boolean),
    'escalation_enabled', coalesce((p ->> 'escalation_enabled')::boolean, (cur ->> 'escalation_enabled')::boolean),
    'escalation_after_minutes', coalesce((p ->> 'escalation_after_minutes')::int, (cur ->> 'escalation_after_minutes')::int),
    'escalation_repeat_minutes', coalesce((p ->> 'escalation_repeat_minutes')::int, (cur ->> 'escalation_repeat_minutes')::int),
    'escalation_max_repeats', coalesce((p ->> 'escalation_max_repeats')::int, (cur ->> 'escalation_max_repeats')::int));
  IF jsonb_typeof(nxt -> 'enabled') <> 'boolean'
     OR jsonb_typeof(nxt -> 'escalation_enabled') <> 'boolean'
     OR (nxt ->> 'alert_threshold')::int NOT BETWEEN 1 AND 1000
     OR (nxt ->> 'alert_window_minutes')::int NOT BETWEEN 1 AND 1440
     OR (nxt ->> 'daily_quota')::int NOT BETWEEN 1 AND 1000
     OR (nxt ->> 'per_user_per_minute')::int NOT BETWEEN 1 AND 600
     OR (nxt ->> 'per_ip_per_minute')::int NOT BETWEEN 1 AND 6000
     OR ((nxt ->> 'retention_days') IS NOT NULL AND (nxt ->> 'retention_days')::int NOT BETWEEN 90 AND 3650)
     OR (nxt ->> 'escalation_after_minutes')::int NOT BETWEEN 5 AND 10080
     OR (nxt ->> 'escalation_repeat_minutes')::int NOT BETWEEN 15 AND 10080
     OR (nxt ->> 'escalation_max_repeats')::int NOT BETWEEN 0 AND 20 THEN
    RAISE EXCEPTION 'invalid client error settings' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.client_errors', nxt,
    'Client error receiver, alert threshold, quotas, retention, admin notification and escalation (Report2 opportunity 5)', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('client_error_settings_update', 'setting',
    'observability.client_errors', cur, nxt, btrim(p_reason));
  RETURN public.client_error_settings_json();
END $$;

CREATE OR REPLACE FUNCTION client_error_alerts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
    FROM (SELECT id, created_at, fingerprint, message, route, report_count, window_minutes, status,
                 escalation_count, last_escalated_at, next_escalation_at
          FROM public.client_error_alerts ORDER BY created_at DESC LIMIT 200) x), '[]'::jsonb),
    'settings', public.client_error_settings_json());
END $$;

-- Escalation pass: job-only, off by default, central notify_admins pipeline.
CREATE OR REPLACE FUNCTION client_error_escalate_due() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; a record; n bigint := 0;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'client_error_escalation' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The client error escalation runs only as its own background job.';
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'observability.client_errors';
  IF NOT coalesce((cfg ->> 'escalation_enabled')::boolean, false) THEN RETURN 0; END IF;
  FOR a IN
    SELECT * FROM public.client_error_alerts
     WHERE status = 'open'
       AND created_at <= now() - make_interval(mins => coalesce((cfg ->> 'escalation_after_minutes')::int, 60))
       AND escalation_count < coalesce((cfg ->> 'escalation_max_repeats')::int, 3)
       AND (next_escalation_at IS NULL OR next_escalation_at <= now())
     ORDER BY created_at
     FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      IF to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
        PERFORM public.notify_admins('client_error_alert_escalated', 'client_error_alert', a.id,
          'Client error alert still open', a.route, NULL);
      END IF;
    EXCEPTION WHEN OTHERS THEN CONTINUE;
    END;
    UPDATE public.client_error_alerts
       SET escalation_count = escalation_count + 1,
           last_escalated_at = now(),
           next_escalation_at = now() + make_interval(mins => coalesce((cfg ->> 'escalation_repeat_minutes')::int, 240))
     WHERE id = a.id;
    PERFORM public.log_system_write('warning', 'client_error_alert',
      'Client error alert escalated',
      jsonb_build_object('code', 'client_error_alert_escalated', 'route', a.route,
        'escalation_count', a.escalation_count + 1, 'fingerprint', a.fingerprint),
      NULL, NULL);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['health_check_cfg()','health_check_settings_json()',
    'admin_set_health_check_settings(jsonb,text)','health_jobs_failed_count(integer)',
    'client_error_settings_json()','admin_set_client_error_settings(jsonb,text)',
    'client_error_alerts_json()','client_error_escalate_due()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION health_check_cfg(), health_check_settings_json(), '
      || 'admin_set_health_check_settings(jsonb,text), health_jobs_failed_count(integer), '
      || 'client_error_settings_json(), admin_set_client_error_settings(jsonb,text), '
      || 'client_error_alerts_json(), client_error_escalate_due() TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('health_check_settings_escalation_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'observability.health_checks',
    'fields', jsonb_build_array('check_storage','check_migrations','check_pdf','check_mail','check_integrity','check_jobs','storage_timeout_ms','jobs_failed_window_hours','jobs_failed_threshold','integrity_unknown_degraded','alert_cadence_minutes','backup_check_hours','purge_interval_hours'),
    'escalation', jsonb_build_array('escalation_enabled','escalation_after_minutes','escalation_repeat_minutes','escalation_max_repeats')),
  'Health check settings and client-error alert escalation, defaults preserve behaviour (migration 9373).');
