-- 11987_api_perf_measurement (#3422): server-side API performance measurement.
-- Mirror: apps/api/prisma/migrations/11987_api_perf_measurement/migration.sql
-- (kept byte-identical). Verify no other open PR claims 11987 at merge time
-- (9611 is the highest number in this carrier; 11987 is free on main).
--
-- Per request the API measures total time, database time (inside calls made
-- through DbService.tx) and the number of those calls, per route template.
-- Stored labels are safe only: method, route template (never a concrete id,
-- query string or body), status class, timings, counts and a query
-- fingerprint (model.method, or raw:<hash of the SQL template text>).
-- Argument values are never read or stored. Samples are buffered in the API
-- process and written in one batch by the signed job door below, so
-- measuring never adds a round trip to the measured request.
--
-- Setting observability.api_perf (admin chooses/activates only, reason +
-- audit on save; defaults in perf_cfg()):
--   enabled true, sample_rate_percent 10 (violations always recorded,
--     stored unsampled so percentiles stay unbiased), retention_days 30,
--   flush_interval_seconds 15, max_buffer_samples 5000,
--   config_refresh_seconds 30,
--   budget_mode warn|enforce, budget_max_queries 50, budget_max_db_ms 1000,
--   budget_max_total_ms 3000 (total time is alert-only: the transaction has
--     committed before it is known; count/database-time enforce in-flight),
--   nplus1_enabled true, nplus1_threshold 8 (same query shape in one request),
--   alerts_enabled true, alert_window_minutes 15, alert_min_occurrences 3,
--   alert_channels [in_app] (subset of in_app/email/sms/whatsapp; the alert
--     row and System Log line always land, notify_admins() is called only
--     when a channel is chosen and the central notification pipeline governs
--     actual delivery per channel policy - no channel is re-implemented here),
--   regression_enabled true, regression_recent_minutes 60,
--   regression_baseline_hours 24, regression_min_samples 30,
--   regression_ratio_percent 150, regression_min_delta_ms 100,
--   regression_cooldown_minutes 240,
--   excluded_routes [/health, /settings/api-perf].
-- Alerts are aggregated: one row per kind/route/fingerprint per alert
-- window, occurrences accumulate, admins are notified once when the
-- occurrence threshold is first crossed in the window.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.api_perf_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  method text NOT NULL CHECK (method ~ '^[A-Z]{2,10}$'),
  route text NOT NULL CHECK (route ~ '^/[A-Za-z0-9_/:.-]{0,199}$'),
  status_class integer NOT NULL CHECK (status_class BETWEEN 1 AND 5),
  total_ms numeric NOT NULL CHECK (total_ms >= 0),
  db_ms numeric NOT NULL CHECK (db_ms >= 0),
  app_ms numeric NOT NULL CHECK (app_ms >= 0),
  query_count integer NOT NULL CHECK (query_count >= 0),
  max_query_ms numeric NOT NULL CHECK (max_query_ms >= 0),
  nplus1_fingerprint text CHECK (nplus1_fingerprint IS NULL
    OR nplus1_fingerprint ~ '^([A-Za-z][A-Za-z0-9_]*\.[A-Za-z]+|raw:[0-9a-f]{16})$'),
  nplus1_count integer NOT NULL DEFAULT 0 CHECK (nplus1_count >= 0),
  budget_breached boolean NOT NULL DEFAULT false,
  sampled boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS api_perf_samples_route_at
  ON public.api_perf_samples (method, route, at DESC);
CREATE INDEX IF NOT EXISTS api_perf_samples_at ON public.api_perf_samples (at DESC);

CREATE TABLE IF NOT EXISTS public.api_perf_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  kind text NOT NULL CHECK (kind IN ('regression', 'nplus1', 'budget_count', 'budget_db', 'budget_total')),
  method text NOT NULL CHECK (method ~ '^[A-Z]{2,10}$'),
  route text NOT NULL CHECK (route ~ '^/[A-Za-z0-9_/:.-]{0,199}$'),
  fingerprint text CHECK (fingerprint IS NULL
    OR fingerprint ~ '^([A-Za-z][A-Za-z0-9_]*\.[A-Za-z]+|raw:[0-9a-f]{16})$'),
  occurrences integer NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  window_minutes integer NOT NULL CHECK (window_minutes >= 1),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  notified boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged')),
  dedup_key text NOT NULL UNIQUE,
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  ack_note text
);
CREATE INDEX IF NOT EXISTS api_perf_alerts_open
  ON public.api_perf_alerts (status, created_at DESC);

REVOKE ALL ON public.api_perf_samples, public.api_perf_alerts FROM PUBLIC;
ALTER TABLE public.api_perf_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_perf_samples FORCE ROW LEVEL SECURITY;
ALTER TABLE public.api_perf_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.api_perf_alerts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS api_perf_samples_definer ON public.api_perf_samples;
CREATE POLICY api_perf_samples_definer ON public.api_perf_samples
  FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS api_perf_alerts_definer ON public.api_perf_alerts;
CREATE POLICY api_perf_alerts_definer ON public.api_perf_alerts
  FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.api_perf',
  '{"enabled": true, "sample_rate_percent": 10, "retention_days": 30,
    "flush_interval_seconds": 15, "max_buffer_samples": 5000, "config_refresh_seconds": 30,
    "budget_mode": "warn", "budget_max_queries": 50, "budget_max_db_ms": 1000,
    "budget_max_total_ms": 3000, "nplus1_enabled": true, "nplus1_threshold": 8,
    "alerts_enabled": true, "alert_window_minutes": 15, "alert_min_occurrences": 3,
    "alert_channels": ["in_app"], "regression_enabled": true,
    "regression_recent_minutes": 60, "regression_baseline_hours": 24,
    "regression_min_samples": 30, "regression_ratio_percent": 150,
    "regression_min_delta_ms": 100, "regression_cooldown_minutes": 240,
    "excluded_routes": ["/health", "/settings/api-perf"]}'::jsonb,
  'API performance measurement: sampling, retention, query budget, N+1, aggregated alerts and regression (11987). Changed only through admin_set_perf_settings.',
  now())
ON CONFLICT (key) DO NOTHING;

-- The no-session reader the API process uses (these values are not secret).
CREATE OR REPLACE FUNCTION perf_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'observability.api_perf';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'sample_rate_percent', least(greatest(coalesce((v ->> 'sample_rate_percent')::int, 10), 0), 100),
    'retention_days', least(greatest(coalesce((v ->> 'retention_days')::int, 30), 1), 365),
    'flush_interval_seconds', least(greatest(coalesce((v ->> 'flush_interval_seconds')::int, 15), 1), 3600),
    'max_buffer_samples', least(greatest(coalesce((v ->> 'max_buffer_samples')::int, 5000), 10), 100000),
    'config_refresh_seconds', least(greatest(coalesce((v ->> 'config_refresh_seconds')::int, 30), 5), 3600),
    'budget_mode', CASE WHEN v ->> 'budget_mode' = 'enforce' THEN 'enforce' ELSE 'warn' END,
    'budget_max_queries', least(greatest(coalesce((v ->> 'budget_max_queries')::int, 50), 1), 10000),
    'budget_max_db_ms', least(greatest(coalesce((v ->> 'budget_max_db_ms')::int, 1000), 1), 600000),
    'budget_max_total_ms', least(greatest(coalesce((v ->> 'budget_max_total_ms')::int, 3000), 1), 600000),
    'nplus1_enabled', coalesce((v ->> 'nplus1_enabled')::boolean, true),
    'nplus1_threshold', least(greatest(coalesce((v ->> 'nplus1_threshold')::int, 8), 2), 1000),
    'alerts_enabled', coalesce((v ->> 'alerts_enabled')::boolean, true),
    'alert_window_minutes', least(greatest(coalesce((v ->> 'alert_window_minutes')::int, 15), 1), 1440),
    'alert_min_occurrences', least(greatest(coalesce((v ->> 'alert_min_occurrences')::int, 3), 1), 10000),
    'alert_channels', CASE WHEN jsonb_typeof(v -> 'alert_channels') = 'array'
      THEN (SELECT coalesce(jsonb_agg(c), '[]'::jsonb) FROM jsonb_array_elements_text(v -> 'alert_channels') c
             WHERE c IN ('in_app', 'email', 'sms', 'whatsapp'))
      ELSE '["in_app"]'::jsonb END,
    'regression_enabled', coalesce((v ->> 'regression_enabled')::boolean, true),
    'regression_recent_minutes', least(greatest(coalesce((v ->> 'regression_recent_minutes')::int, 60), 5), 10080),
    'regression_baseline_hours', least(greatest(coalesce((v ->> 'regression_baseline_hours')::int, 24), 1), 2160),
    'regression_min_samples', least(greatest(coalesce((v ->> 'regression_min_samples')::int, 30), 1), 100000),
    'regression_ratio_percent', least(greatest(coalesce((v ->> 'regression_ratio_percent')::int, 150), 101), 10000),
    'regression_min_delta_ms', least(greatest(coalesce((v ->> 'regression_min_delta_ms')::int, 100), 0), 600000),
    'regression_cooldown_minutes', least(greatest(coalesce((v ->> 'regression_cooldown_minutes')::int, 240), 1), 10080),
    'excluded_routes', CASE WHEN jsonb_typeof(v -> 'excluded_routes') = 'array'
      THEN (SELECT coalesce(jsonb_agg(r), '[]'::jsonb) FROM jsonb_array_elements_text(v -> 'excluded_routes') r
             WHERE r ~ '^/[A-Za-z0-9_/:.-]{0,199}$')
      ELSE '["/health", "/settings/api-perf"]'::jsonb END);
END $$;

CREATE OR REPLACE FUNCTION perf_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN public.perf_cfg() || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'badge_en', CASE WHEN (public.perf_cfg() ->> 'enabled')::boolean THEN 'On' ELSE 'Off' END,
    'badge_ar', CASE WHEN (public.perf_cfg() ->> 'enabled')::boolean THEN 'مفعّل' ELSE 'معطّل' END);
END $$;

CREATE OR REPLACE FUNCTION admin_set_perf_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cur jsonb; nxt jsonb; bad text; k text;
  bool_keys text[] := ARRAY['enabled', 'nplus1_enabled', 'alerts_enabled', 'regression_enabled'];
  int_keys text[] := ARRAY['sample_rate_percent', 'retention_days', 'flush_interval_seconds',
    'max_buffer_samples', 'config_refresh_seconds', 'budget_max_queries', 'budget_max_db_ms',
    'budget_max_total_ms', 'nplus1_threshold', 'alert_window_minutes', 'alert_min_occurrences',
    'regression_recent_minutes', 'regression_baseline_hours', 'regression_min_samples',
    'regression_ratio_percent', 'regression_min_delta_ms', 'regression_cooldown_minutes'];
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid api perf settings' USING ERRCODE = 'check_violation'; END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key <> ALL (bool_keys || int_keys
     || ARRAY['budget_mode', 'alert_channels', 'excluded_routes']);
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown api perf settings: %', bad USING ERRCODE = 'check_violation'; END IF;
  cur := public.perf_cfg();
  nxt := cur;
  FOREACH k IN ARRAY bool_keys LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'boolean' THEN
        RAISE EXCEPTION 'invalid api perf settings: % is true or false', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], p -> k);
    END IF;
  END LOOP;
  FOREACH k IN ARRAY int_keys LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'number' OR (p ->> k) !~ '^[0-9]{1,9}$' THEN
        RAISE EXCEPTION 'invalid api perf settings: % is a whole number', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], to_jsonb((p ->> k)::bigint));
    END IF;
  END LOOP;
  IF p ? 'budget_mode' THEN
    IF p ->> 'budget_mode' NOT IN ('warn', 'enforce') THEN
      RAISE EXCEPTION 'invalid api perf settings: budget_mode is warn or enforce' USING ERRCODE = 'check_violation'; END IF;
    nxt := jsonb_set(nxt, ARRAY['budget_mode'], p -> 'budget_mode');
  END IF;
  IF p ? 'alert_channels' THEN
    IF jsonb_typeof(p -> 'alert_channels') <> 'array'
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'alert_channels') c
                   WHERE c NOT IN ('in_app', 'email', 'sms', 'whatsapp')) THEN
      RAISE EXCEPTION 'invalid api perf settings: alert_channels' USING ERRCODE = 'check_violation'; END IF;
    nxt := jsonb_set(nxt, ARRAY['alert_channels'], p -> 'alert_channels');
  END IF;
  IF p ? 'excluded_routes' THEN
    IF jsonb_typeof(p -> 'excluded_routes') <> 'array'
       OR jsonb_array_length(p -> 'excluded_routes') > 50
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'excluded_routes') r
                   WHERE r !~ '^/[A-Za-z0-9_/:.-]{0,199}$') THEN
      RAISE EXCEPTION 'invalid api perf settings: excluded_routes' USING ERRCODE = 'check_violation'; END IF;
    nxt := jsonb_set(nxt, ARRAY['excluded_routes'], p -> 'excluded_routes');
  END IF;
  IF (nxt ->> 'sample_rate_percent')::int NOT BETWEEN 0 AND 100
     OR (nxt ->> 'retention_days')::int NOT BETWEEN 1 AND 365
     OR (nxt ->> 'flush_interval_seconds')::int NOT BETWEEN 1 AND 3600
     OR (nxt ->> 'max_buffer_samples')::int NOT BETWEEN 10 AND 100000
     OR (nxt ->> 'config_refresh_seconds')::int NOT BETWEEN 5 AND 3600
     OR (nxt ->> 'budget_max_queries')::int NOT BETWEEN 1 AND 10000
     OR (nxt ->> 'budget_max_db_ms')::int NOT BETWEEN 1 AND 600000
     OR (nxt ->> 'budget_max_total_ms')::int NOT BETWEEN 1 AND 600000
     OR (nxt ->> 'nplus1_threshold')::int NOT BETWEEN 2 AND 1000
     OR (nxt ->> 'alert_window_minutes')::int NOT BETWEEN 1 AND 1440
     OR (nxt ->> 'alert_min_occurrences')::int NOT BETWEEN 1 AND 10000
     OR (nxt ->> 'regression_recent_minutes')::int NOT BETWEEN 5 AND 10080
     OR (nxt ->> 'regression_baseline_hours')::int NOT BETWEEN 1 AND 2160
     OR (nxt ->> 'regression_min_samples')::int NOT BETWEEN 1 AND 100000
     OR (nxt ->> 'regression_ratio_percent')::int NOT BETWEEN 101 AND 10000
     OR (nxt ->> 'regression_min_delta_ms')::int NOT BETWEEN 0 AND 600000
     OR (nxt ->> 'regression_cooldown_minutes')::int NOT BETWEEN 1 AND 10080 THEN
    RAISE EXCEPTION 'invalid api perf settings' USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.api_perf', nxt,
    'API performance measurement: sampling, retention, query budget, N+1, aggregated alerts and regression (11987). Changed only through admin_set_perf_settings.',
    public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('api_perf_settings_update', 'setting',
    'observability.api_perf', cur, nxt, btrim(p_reason));
  RETURN public.perf_settings_json();
END $$;

-- One aggregated alert upsert + threshold notification. Internal helper:
-- no EXECUTE for pmis_app (only the definer doors below call it).
CREATE OR REPLACE FUNCTION perf_raise_alert(
  p_kind text, p_method text, p_route text, p_fingerprint text,
  p_requests integer, p_window_minutes integer, p_detail jsonb, p_bucket_seconds integer)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.perf_cfg();
  bucket bigint := floor(extract(epoch FROM clock_timestamp()) / greatest(p_bucket_seconds, 60))::bigint;
  dedup text := p_kind || '|' || p_method || '|' || p_route || '|' || coalesce(p_fingerprint, '') || '|' || bucket::text;
  alert_id uuid; occ integer; was_notified boolean;
BEGIN
  INSERT INTO public.api_perf_alerts
    (kind, method, route, fingerprint, occurrences, window_minutes, detail, dedup_key)
  VALUES (p_kind, p_method, p_route, p_fingerprint, greatest(p_requests, 1), p_window_minutes,
          coalesce(p_detail, '{}'::jsonb)
            || jsonb_build_object('requested_channels', cfg -> 'alert_channels'),
          dedup)
  ON CONFLICT (dedup_key) DO UPDATE SET
    occurrences = public.api_perf_alerts.occurrences + EXCLUDED.occurrences,
    detail = EXCLUDED.detail,
    updated_at = clock_timestamp(),
    status = 'open'
  RETURNING id, occurrences, notified INTO alert_id, occ, was_notified;
  IF NOT was_notified
     AND occ >= (cfg ->> 'alert_min_occurrences')::int
     AND coalesce((cfg ->> 'alerts_enabled')::boolean, true) THEN
    UPDATE public.api_perf_alerts SET notified = true WHERE id = alert_id;
    PERFORM public.log_system_write('warn', 'api_perf_alert',
      'API performance alert',
      jsonb_build_object('code', 'api_perf_alert', 'kind', p_kind, 'method', p_method,
        'route', p_route, 'fingerprint', p_fingerprint, 'occurrences', occ,
        'window_minutes', p_window_minutes),
      NULL, NULL);
    IF jsonb_array_length(coalesce(cfg -> 'alert_channels', '[]'::jsonb)) > 0
       AND to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
      BEGIN
        PERFORM public.notify_admins('api_perf_alert', 'api_perf_alert', alert_id,
          'API performance alert: ' || p_kind, p_method || ' ' || p_route, NULL);
      EXCEPTION WHEN OTHERS THEN NULL; END;
    END IF;
  END IF;
  RETURN alert_id;
END $$;

-- The flush door: only the signed api_perf_flush job. Invalid sample rows
-- (unsafe labels, out-of-range numbers) are skipped, never stored.
CREATE OR REPLACE FUNCTION perf_record_batch(p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.perf_cfg();
  s jsonb; v jsonb; inserted integer := 0; one integer;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'api_perf_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The API perf flush runs only as its own background job.';
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN 0; END IF;
  IF jsonb_typeof(p -> 'samples') = 'array' THEN
    FOR s IN SELECT value FROM jsonb_array_elements(p -> 'samples') LIMIT 10000 LOOP
     BEGIN
      CONTINUE WHEN coalesce(s ->> 'method', '') !~ '^[A-Z]{2,10}$'
        OR coalesce(s ->> 'route', '') !~ '^/[A-Za-z0-9_/:.-]{0,199}$'
        OR (s ->> 'route') ~ '/[0-9]+(/|$)'
        OR (s ->> 'route') ~ '[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}'
        OR coalesce((s ->> 'status_class')::int, 0) NOT BETWEEN 1 AND 5
        OR coalesce((s ->> 'total_ms')::numeric, -1) < 0
        OR coalesce((s ->> 'db_ms')::numeric, -1) < 0
        OR coalesce((s ->> 'query_count')::int, -1) < 0
        OR ((s ->> 'nplus1_fingerprint') IS NOT NULL
            AND (s ->> 'nplus1_fingerprint') !~ '^([A-Za-z][A-Za-z0-9_]*\.[A-Za-z]+|raw:[0-9a-f]{16})$');
      INSERT INTO public.api_perf_samples
        (method, route, status_class, total_ms, db_ms, app_ms, query_count,
         max_query_ms, nplus1_fingerprint, nplus1_count, budget_breached, sampled)
      VALUES (s ->> 'method', s ->> 'route', (s ->> 'status_class')::int,
        (s ->> 'total_ms')::numeric, (s ->> 'db_ms')::numeric,
        greatest(coalesce((s ->> 'app_ms')::numeric, 0), 0),
        (s ->> 'query_count')::int,
        greatest(coalesce((s ->> 'max_query_ms')::numeric, 0), 0),
        s ->> 'nplus1_fingerprint',
        greatest(coalesce((s ->> 'nplus1_count')::int, 0), 0),
        coalesce((s ->> 'budget_breached')::boolean, false),
        coalesce((s ->> 'sampled')::boolean, true));
      GET DIAGNOSTICS one = ROW_COUNT;
      inserted := inserted + one;
     EXCEPTION WHEN OTHERS THEN
      -- one malformed row never loses the rest of the batch
      NULL;
     END;
    END LOOP;
  END IF;
  IF coalesce((cfg ->> 'alerts_enabled')::boolean, true)
     AND jsonb_typeof(p -> 'violations') = 'array' THEN
    FOR v IN SELECT value FROM jsonb_array_elements(p -> 'violations') LIMIT 1000 LOOP
     BEGIN
      CONTINUE WHEN coalesce(v ->> 'kind', '') NOT IN ('nplus1', 'budget_count', 'budget_db', 'budget_total')
        OR coalesce(v ->> 'method', '') !~ '^[A-Z]{2,10}$'
        OR coalesce(v ->> 'route', '') !~ '^/[A-Za-z0-9_/:.-]{0,199}$'
        OR (v ->> 'route') ~ '/[0-9]+(/|$)'
        OR ((v ->> 'fingerprint') IS NOT NULL
            AND (v ->> 'fingerprint') !~ '^([A-Za-z][A-Za-z0-9_]*\.[A-Za-z]+|raw:[0-9a-f]{16})$');
      PERFORM public.perf_raise_alert(
        v ->> 'kind', v ->> 'method', v ->> 'route', v ->> 'fingerprint',
        greatest(coalesce((v ->> 'requests')::int, 1), 1),
        (cfg ->> 'alert_window_minutes')::int,
        jsonb_build_object(
          'occurrences', greatest(coalesce((v ->> 'occurrences')::int, 0), 0),
          'query_count', greatest(coalesce((v ->> 'query_count')::int, 0), 0),
          'db_ms', greatest(coalesce((v ->> 'db_ms')::numeric, 0), 0),
          'total_ms', greatest(coalesce((v ->> 'total_ms')::numeric, 0), 0),
          'threshold', greatest(coalesce((v ->> 'threshold')::numeric, 0), 0)),
        (cfg ->> 'alert_window_minutes')::int * 60);
     EXCEPTION WHEN OTHERS THEN
      NULL;
     END;
    END LOOP;
  END IF;
  RETURN inserted;
END $$;

-- Per-route percentiles over sampled rows only, plus the aggregated alerts.
CREATE OR REPLACE FUNCTION perf_summary_json(p_window_hours integer DEFAULT 24) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE hours integer := least(greatest(coalesce(p_window_hours, 24), 1), 2160);
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'settings', public.perf_settings_json(),
    'window_hours', hours,
    'routes', coalesce((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.p95_ms DESC NULLS LAST)
      FROM (
        SELECT method, route,
          count(*)::int AS samples,
          round(percentile_cont(0.5) WITHIN GROUP (ORDER BY total_ms)::numeric, 2) AS p50_ms,
          round(percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)::numeric, 2) AS p95_ms,
          round(percentile_cont(0.99) WITHIN GROUP (ORDER BY total_ms)::numeric, 2) AS p99_ms,
          round(percentile_cont(0.95) WITHIN GROUP (ORDER BY db_ms)::numeric, 2) AS db_p95_ms,
          round(percentile_cont(0.95) WITHIN GROUP (ORDER BY app_ms)::numeric, 2) AS app_p95_ms,
          round(avg(query_count)::numeric, 2) AS avg_queries,
          max(query_count) AS max_queries,
          count(*) FILTER (WHERE nplus1_count > 0)::int AS nplus1_requests,
          count(*) FILTER (WHERE budget_breached)::int AS budget_breaches
        FROM public.api_perf_samples
        WHERE sampled AND at >= now() - make_interval(hours => hours)
        GROUP BY method, route
        ORDER BY percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) DESC NULLS LAST
        LIMIT 200
      ) x), '[]'::jsonb),
    'alerts', coalesce((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC)
      FROM (
        SELECT id, created_at, updated_at, kind, method, route, fingerprint,
               occurrences, window_minutes, detail, notified, status
        FROM public.api_perf_alerts
        ORDER BY created_at DESC LIMIT 200
      ) a), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION perf_ack_alert(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before_row jsonb; after_row jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT to_jsonb(a) INTO before_row FROM public.api_perf_alerts a WHERE a.id = p_id;
  IF before_row IS NULL THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'no_data_found'; END IF;
  UPDATE public.api_perf_alerts
     SET status = 'acknowledged', acknowledged_at = now(),
         acknowledged_by = public.app_actor(), ack_note = btrim(p_reason),
         updated_at = now()
   WHERE id = p_id
  RETURNING to_jsonb(api_perf_alerts) INTO after_row;
  PERFORM public.log_audit_write('api_perf_alert_ack', 'api_perf_alert',
    p_id::text, before_row, after_row, btrim(p_reason));
  RETURN public.perf_summary_json(24);
END $$;

-- Regression check: recent p95 against the baseline p95 before it, per
-- route, sampled rows only, minimum samples on both sides. Job-only.
CREATE OR REPLACE FUNCTION perf_regression_check() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.perf_cfg(); r record; raised bigint := 0;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'api_perf_regression' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The API perf regression check runs only as its own background job.';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'regression_enabled')::boolean, true)
     OR NOT coalesce((cfg ->> 'alerts_enabled')::boolean, true) THEN
    RETURN 0; END IF;
  FOR r IN
    WITH recent AS (
      SELECT method, route, count(*) AS n,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95
      FROM public.api_perf_samples
      WHERE sampled AND at >= now() - make_interval(mins => (cfg ->> 'regression_recent_minutes')::int)
      GROUP BY method, route
    ), baseline AS (
      SELECT method, route, count(*) AS n,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms) AS p95
      FROM public.api_perf_samples
      WHERE sampled
        AND at < now() - make_interval(mins => (cfg ->> 'regression_recent_minutes')::int)
        AND at >= now() - make_interval(mins => (cfg ->> 'regression_recent_minutes')::int)
                          - make_interval(hours => (cfg ->> 'regression_baseline_hours')::int)
      GROUP BY method, route
    )
    SELECT recent.method, recent.route, recent.n AS recent_n, baseline.n AS baseline_n,
           round(recent.p95::numeric, 2) AS recent_p95,
           round(baseline.p95::numeric, 2) AS baseline_p95
    FROM recent JOIN baseline USING (method, route)
    WHERE recent.n >= (cfg ->> 'regression_min_samples')::int
      AND baseline.n >= (cfg ->> 'regression_min_samples')::int
      AND baseline.p95 > 0
      AND recent.p95 >= baseline.p95 * (cfg ->> 'regression_ratio_percent')::numeric / 100
      AND recent.p95 - baseline.p95 >= (cfg ->> 'regression_min_delta_ms')::numeric
  LOOP
    PERFORM public.perf_raise_alert('regression', r.method, r.route, NULL,
      (cfg ->> 'alert_min_occurrences')::int,
      (cfg ->> 'regression_recent_minutes')::int,
      jsonb_build_object('recent_p95_ms', r.recent_p95, 'baseline_p95_ms', r.baseline_p95,
        'recent_samples', r.recent_n, 'baseline_samples', r.baseline_n,
        'ratio_percent', (cfg ->> 'regression_ratio_percent')::int,
        'min_delta_ms', (cfg ->> 'regression_min_delta_ms')::int),
      (cfg ->> 'regression_cooldown_minutes')::int * 60);
    raised := raised + 1;
  END LOOP;
  RETURN raised;
END $$;

-- Retention purge: samples past retention_days; acknowledged alerts past
-- retention_days (open alerts stay until acknowledged). Job-only.
CREATE OR REPLACE FUNCTION perf_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.perf_cfg(); n bigint; m bigint;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'api_perf_purge' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The API perf purge runs only as its own background job.';
  END IF;
  DELETE FROM public.api_perf_samples
   WHERE at < now() - make_interval(days => (cfg ->> 'retention_days')::int);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.api_perf_alerts
   WHERE status = 'acknowledged'
     AND created_at < now() - make_interval(days => (cfg ->> 'retention_days')::int);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['perf_cfg()', 'perf_settings_json()',
    'admin_set_perf_settings(jsonb,text)', 'perf_raise_alert(text,text,text,text,integer,integer,jsonb,integer)',
    'perf_record_batch(jsonb)', 'perf_summary_json(integer)', 'perf_ack_alert(uuid,text)',
    'perf_regression_check()', 'perf_purge()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION perf_cfg(), perf_settings_json(), '
      || 'admin_set_perf_settings(jsonb,text), perf_record_batch(jsonb), '
      || 'perf_summary_json(integer), perf_ack_alert(uuid,text), '
      || 'perf_regression_check(), perf_purge() TO pmis_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('api_perf_measurement_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'observability.api_perf',
    'tables', jsonb_build_array('api_perf_samples', 'api_perf_alerts'),
    'fields', jsonb_build_array('enabled', 'sample_rate_percent', 'retention_days',
      'flush_interval_seconds', 'max_buffer_samples', 'config_refresh_seconds',
      'budget_mode', 'budget_max_queries', 'budget_max_db_ms', 'budget_max_total_ms',
      'nplus1_enabled', 'nplus1_threshold', 'alerts_enabled', 'alert_window_minutes',
      'alert_min_occurrences', 'alert_channels', 'regression_enabled',
      'regression_recent_minutes', 'regression_baseline_hours', 'regression_min_samples',
      'regression_ratio_percent', 'regression_min_delta_ms', 'regression_cooldown_minutes',
      'excluded_routes')),
  'Server-side API performance measurement with query budget, N+1 detection and regression alerts (migration 11987).');

-- Table privileges for the definer doors (the functions run as pmis_definer;
-- RLS policies above are TO pmis_definer, so the role also needs the grants).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.api_perf_samples, public.api_perf_alerts TO pmis_definer;
ALTER TABLE public.api_perf_samples OWNER TO pmis_definer;
ALTER TABLE public.api_perf_alerts OWNER TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.api_perf_samples, public.api_perf_alerts TO pmis_reset_owner';
  END IF;
END $$;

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
  ('observability.api_perf', 'observability', 'object', '{"enabled": true, "sample_rate_percent": 10, "retention_days": 30, "flush_interval_seconds": 15, "max_buffer_samples": 5000, "config_refresh_seconds": 30, "budget_mode": "warn", "budget_max_queries": 50, "budget_max_db_ms": 1000, "budget_max_total_ms": 3000, "nplus1_enabled": true, "nplus1_threshold": 8, "alerts_enabled": true, "alert_window_minutes": 15, "alert_min_occurrences": 3, "alert_channels": ["in_app"], "regression_enabled": true, "regression_recent_minutes": 60, "regression_baseline_hours": 24, "regression_min_samples": 30, "regression_ratio_percent": 150, "regression_min_delta_ms": 100, "regression_cooldown_minutes": 240, "excluded_routes": ["/health", "/settings/api-perf"]}'::jsonb, 'admin_set_perf_settings', '/settings/api-perf', 'API performance measurement (migration 11987): sampling, retention, query budget, N+1 detection, aggregated alerts and regression.', 'settings registry observability keys (11987): key seeded by this carrier, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","sample_rate_percent","retention_days","flush_interval_seconds","max_buffer_samples","config_refresh_seconds","budget_mode","budget_max_queries","budget_max_db_ms","budget_max_total_ms","nplus1_enabled","nplus1_threshold","alerts_enabled","alert_window_minutes","alert_min_occurrences","alert_channels","regression_enabled","regression_recent_minutes","regression_baseline_hours","regression_min_samples","regression_ratio_percent","regression_min_delta_ms","regression_cooldown_minutes","excluded_routes"]}'::jsonb, '{"control":"json","section":"observability","label_en":"API performance measurement","label_ar":"قياس أداء واجهة البرمجة","order":110}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/api-perf","en":"API performance settings","ar":"إعدادات أداء واجهة البرمجة"}]'::jsonb),
  ('observability.client_errors', 'observability', 'object', '{"enabled": true, "alert_threshold": 5, "alert_window_minutes": 15, "daily_quota": 60, "per_user_per_minute": 30, "per_ip_per_minute": 60, "retention_days": null, "notify_admins_on_alert": false, "escalation_enabled": false, "escalation_after_minutes": 60, "escalation_repeat_minutes": 240, "escalation_max_repeats": 3}'::jsonb, 'admin_set_client_error_settings', '/settings/client-errors', 'Client error receiver (migrations 9113, 9372, 9373): alert threshold, quotas, retention, admin notification and escalation (off by default).', 'settings registry observability keys (11987): key seeded by 9113/9372/9373, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["enabled","alert_threshold","alert_window_minutes","daily_quota","per_user_per_minute","per_ip_per_minute","retention_days","notify_admins_on_alert","escalation_enabled","escalation_after_minutes","escalation_repeat_minutes","escalation_max_repeats"]}'::jsonb, '{"control":"json","section":"observability","label_en":"Client error receiver","label_ar":"مستقبل أخطاء العميل","order":111}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/client-errors","en":"Client error settings","ar":"إعدادات أخطاء العميل"}]'::jsonb),
  ('observability.health_checks', 'observability', 'object', '{"check_storage": true, "check_migrations": true, "check_pdf": true, "check_mail": true, "check_integrity": true, "check_jobs": true, "storage_timeout_ms": 3000, "jobs_failed_window_hours": 24, "jobs_failed_threshold": 1, "integrity_unknown_degraded": false, "alert_cadence_minutes": 5, "backup_check_hours": 6, "purge_interval_hours": 24}'::jsonb, 'admin_set_health_check_settings', '/settings/system-health', 'Health check switches, thresholds and job cadences (migration 9373). Defaults preserve the former constants.', 'settings registry observability keys (11987): key seeded by 9373, declared with its complete seed default', now(), ARRAY['global'], '{"required_keys":["check_storage","check_migrations","check_pdf","check_mail","check_integrity","check_jobs","storage_timeout_ms","jobs_failed_window_hours","jobs_failed_threshold","integrity_unknown_degraded","alert_cadence_minutes","backup_check_hours","purge_interval_hours"]}'::jsonb, '{"control":"json","section":"observability","label_en":"Health checks","label_ar":"فحوص السلامة","order":112}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/system-health","en":"System health settings","ar":"إعدادات سلامة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
