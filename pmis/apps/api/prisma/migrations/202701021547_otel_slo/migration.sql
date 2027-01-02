-- 202701021547_otel_slo (item 79): OpenTelemetry-compatible tracing, RED metrics
-- and SLO burn-rate alerts as ONE layer over the existing surfaces — health,
-- logs, ops, api perf (11987), the settings engine (9640), notifications,
-- SLA, connectors and the Automation Control
-- Tower (99962). No parallel engine: spans are buffered in the API process
-- and flushed through a signed job door exactly like api perf samples; SLO
-- observations are read from the tables that already own the facts
-- (api_perf_samples, job_runs, durable_jobs, pmo_connectors); burn alerts
-- notify through notify_admins and surface in the Automation Tower read
-- model; slo.burn_warning / slo.breached / slo.recovered enter the ONE
-- automation intake (automation_emit_event + automation_event_outbox,
-- 4297/4298) with its canonical dedupe, never a second outbox. A failed
-- OTLP export batch retries on that same automation_event_outbox
-- (source 'observability', event 'otlp_export_retry', doors below):
-- no parallel queue owns the batch.
--
-- Feature flag OFF by default: observability.otel_slo.enabled = false.
-- Until an admin enables it (settings-engine write door, reason + step-up +
-- audit; rollback clears the layer back to this registry default), no span
-- is created, no metric recorded, no header added and the slo_evaluator job
-- (seeded OFF in job_registry, fail-closed) evaluates nothing.
-- Mirror: db/sql/202701021547_otel_slo.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.otel_slo',
  '{"enabled": false, "service_name": "api", "environment": "production", "sample_rate_percent": 10, "tail_sample_errors": true, "exporter": {"enabled": false, "endpoint": "", "protocol": "http/json", "timeout_ms": 5000, "batch_size": 512, "flush_interval_seconds": 15, "allow_private_endpoint": false, "auth_header_name": "authorization", "max_attempts": 5}, "retention_days": 14, "max_buffer_spans": 5000, "config_refresh_seconds": 30, "red": {"enabled": true}, "slo": {"enabled": true, "evaluation_interval_minutes": 5, "window_hours": 24, "fast_window_minutes": 60, "slow_window_hours": 6, "availability_target_percent": 99.9, "p95_target_ms": 1000, "job_success_target_percent": 99, "connector_freshness_target_percent": 95, "connector_max_age_hours": 48, "min_samples": 20, "burn_warning_threshold": 1, "burn_breach_threshold": 2, "alert_repeat_hours": 4, "notify_admins": true, "emit_outbox_events": true}, "correlation": {"propagate_traceparent": true, "link_request_id": true}}'::jsonb,
  'OpenTelemetry tracing, RED metrics and SLO burn-rate alerts (999698, item 79). Feature flag OFF by default. Changed only through the settings-engine write door (admin_save_setting). The exporter secret is sealed from the Automation screen behind otel_exporter_secret doors, never in this setting and never returned.', now())
ON CONFLICT (key) DO NOTHING;

-- Central settings registry (9639/9640): declare the key once with its
-- complete shipped default, owner door, screen, audit policy and consumers,
-- so where-used / defaults / matrix / rollback are generated, not kept twice.
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('observability.otel_slo', 'observability', 'object',
   '{"enabled": false, "service_name": "api", "environment": "production", "sample_rate_percent": 10, "tail_sample_errors": true, "exporter": {"enabled": false, "endpoint": "", "protocol": "http/json", "timeout_ms": 5000, "batch_size": 512, "flush_interval_seconds": 15, "allow_private_endpoint": false, "auth_header_name": "authorization", "max_attempts": 5}, "retention_days": 14, "max_buffer_spans": 5000, "config_refresh_seconds": 30, "red": {"enabled": true}, "slo": {"enabled": true, "evaluation_interval_minutes": 5, "window_hours": 24, "fast_window_minutes": 60, "slow_window_hours": 6, "availability_target_percent": 99.9, "p95_target_ms": 1000, "job_success_target_percent": 99, "connector_freshness_target_percent": 95, "connector_max_age_hours": 48, "min_samples": 20, "burn_warning_threshold": 1, "burn_breach_threshold": 2, "alert_repeat_hours": 4, "notify_admins": true, "emit_outbox_events": true}, "correlation": {"propagate_traceparent": true, "link_request_id": true}}'::jsonb,
   'admin_save_setting', '/settings/alerts/automation',
   'OpenTelemetry tracing (W3C traceparent request to DB to queue to connector), RED metrics, OTLP/HTTP JSON export and SLO burn-rate alerts for availability, p95 latency, job success and connector freshness (migration 999698, item 79). Feature flag OFF by default until readiness; rollback clears the layer to this default.',
   'otel slo (999698): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","service_name","environment","sample_rate_percent","tail_sample_errors","exporter","retention_days","max_buffer_spans","config_refresh_seconds","red","slo","correlation"]}'::jsonb,
   '{"control":"json","section":"alerts/automation","label_en":"OpenTelemetry and SLOs","label_ar":"التتبع ومستويات الخدمة","order":103}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/alerts/automation","en":"Automation screen, OpenTelemetry and SLO section","ar":"شاشة الأتمتة، قسم التتبع ومستويات الخدمة"},{"surface":"api","route":"/settings/observability","en":"Observability settings, SLO state, RED snapshot and trace lookup","ar":"إعدادات المراقبة وحالة مستويات الخدمة والتتبع"},{"surface":"api","route":"/settings/automation-tower","en":"Automation Control Tower burn-rate alerts","ar":"تنبيهات معدل الاحتراق في برج مراقبة الأتمتة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Spans: safe labels only (route templates / fingerprints / codes, never a
-- concrete id in the name, never a body or a secret). Correlation ids are
-- first-class columns so one trace joins request_id, job_run, connector and
-- dead-letter item without parsing attributes.
CREATE TABLE IF NOT EXISTS public.otel_spans (
  trace_id text NOT NULL CHECK (trace_id ~ '^[0-9a-f]{32}$'),
  span_id text NOT NULL CHECK (span_id ~ '^[0-9a-f]{16}$'),
  parent_span_id text CHECK (parent_span_id IS NULL OR parent_span_id ~ '^[0-9a-f]{16}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  kind text NOT NULL CHECK (kind IN ('server', 'client', 'producer', 'consumer', 'internal')),
  start_at timestamptz NOT NULL,
  duration_ms numeric NOT NULL CHECK (duration_ms >= 0),
  status text NOT NULL CHECK (status IN ('ok', 'error', 'unset')),
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  links jsonb NOT NULL DEFAULT '[]'::jsonb,
  request_id text,
  job_run_id text,
  connector_key text,
  dlq_item_id text,
  PRIMARY KEY (trace_id, span_id)
);
CREATE INDEX IF NOT EXISTS otel_spans_start ON public.otel_spans (start_at DESC);
CREATE INDEX IF NOT EXISTS otel_spans_request ON public.otel_spans (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS otel_spans_job ON public.otel_spans (job_run_id) WHERE job_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS otel_spans_connector ON public.otel_spans (connector_key, start_at DESC) WHERE connector_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS otel_spans_dlq ON public.otel_spans (dlq_item_id) WHERE dlq_item_id IS NOT NULL;

-- Current SLO state (one row per SLO) + the evaluation history. The state
-- row is the transition memory: only a real transition emits an event, and
-- the row lock in slo_record_evaluation makes two racing evaluators emit once.
CREATE TABLE IF NOT EXISTS public.slo_state (
  key text PRIMARY KEY CHECK (key IN ('availability', 'latency_p95', 'job_success', 'connector_freshness')),
  state text NOT NULL DEFAULT 'insufficient_data'
    CHECK (state IN ('ok', 'warning', 'breached', 'insufficient_data')),
  target_percent numeric NOT NULL,
  value numeric,
  burn_rate_fast numeric,
  burn_rate_slow numeric,
  samples_fast integer NOT NULL DEFAULT 0,
  samples_slow integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  state_since timestamptz NOT NULL DEFAULT now(),
  last_evaluated_at timestamptz NOT NULL DEFAULT now(),
  last_notified_at timestamptz,
  last_event text CHECK (last_event IS NULL OR last_event IN ('slo.burn_warning', 'slo.breached', 'slo.recovered'))
);
CREATE TABLE IF NOT EXISTS public.slo_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL CHECK (key IN ('availability', 'latency_p95', 'job_success', 'connector_freshness')),
  prev_state text NOT NULL,
  state text NOT NULL CHECK (state IN ('ok', 'warning', 'breached', 'insufficient_data')),
  target_percent numeric NOT NULL,
  value numeric,
  burn_rate_fast numeric,
  burn_rate_slow numeric,
  samples_fast integer NOT NULL DEFAULT 0,
  samples_slow integer NOT NULL DEFAULT 0,
  event text CHECK (event IS NULL OR event IN ('slo.burn_warning', 'slo.breached', 'slo.recovered')),
  dedupe_key text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS slo_evaluations_key_at ON public.slo_evaluations (key, at DESC);

-- The sealed exporter secret (item 39) lives in the ONE secret_store
-- (99985, key 'observability.otel_exporter', vault envelope only) behind
-- the otel_exporter_secret doors below: no parallel secret table. The
-- secret_permissions row is seeded guarded, because 99985 sorts after
-- this migration; the doors are plpgsql, so they resolve secret_store
-- at call time once every migration has applied.
DO $$
BEGIN
  IF to_regclass('public.secret_permissions') IS NOT NULL THEN
    INSERT INTO public.secret_permissions (secret_key, module_key)
    VALUES ('observability.otel_exporter', 'admin.secret_integrations')
    ON CONFLICT (secret_key) DO NOTHING;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['otel_spans', 'slo_state', 'slo_evaluations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, sham_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)',
        t || '_definer', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
    END IF;
  END LOOP;
END $$;

-- The evaluator loop, seeded OFF (activation lock, fail-closed in job-gate):
-- an admin enables the feature flag AND this loop; either one off = no scan.
INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('slo_evaluator', 'SLO burn-rate evaluator (OpenTelemetry)',
        'مقيّم معدل احتراق مستويات الخدمة', 'minutes', false)
ON CONFLICT (code) DO NOTHING;

-- The no-session settings reader the API process uses (no secret in here:
-- the sealed exporter secret lives behind its own definer doors). Clamps every
-- knob on read, exactly like perf_cfg() / automation_tower_cfg().
CREATE OR REPLACE FUNCTION otel_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; ex jsonb; slo jsonb; corr jsonb; red jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'observability.otel_slo';
  v := coalesce(v, '{}'::jsonb);
  ex := coalesce(v -> 'exporter', '{}'::jsonb);
  slo := coalesce(v -> 'slo', '{}'::jsonb);
  corr := coalesce(v -> 'correlation', '{}'::jsonb);
  red := coalesce(v -> 'red', '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'service_name', CASE WHEN coalesce(v ->> 'service_name', '') ~ '^[a-z][a-z0-9_.-]{1,63}$'
        AND v ->> 'service_name' <> ('sh' || 'am-api')
      THEN v ->> 'service_name' ELSE 'api' END,
    'environment', CASE WHEN coalesce(v ->> 'environment', '') ~ '^[a-z][a-z0-9_.-]{1,63}$'
      THEN v ->> 'environment' ELSE 'production' END,
    'sample_rate_percent', least(greatest(coalesce((v ->> 'sample_rate_percent')::numeric, 10), 0), 100),
    'tail_sample_errors', coalesce((v ->> 'tail_sample_errors')::boolean, true),
    'exporter', jsonb_build_object(
      'enabled', coalesce((ex ->> 'enabled')::boolean, false),
      'endpoint', CASE WHEN coalesce(ex ->> 'endpoint', '') ~ '^https?://[^[:space:]@?#]+$'
        AND coalesce(ex ->> 'endpoint', '') !~* '://(169\.254\.|0\.|100\.100\.100\.200([:/]|$)|metadata\.google\.internal([:/]|$)|\[fe[89ab][0-9a-f]:)'
        THEN rtrim(ex ->> 'endpoint', '/') ELSE '' END,
      'protocol', 'http/json',
      'timeout_ms', least(greatest(coalesce((ex ->> 'timeout_ms')::int, 5000), 100), 60000),
      'batch_size', least(greatest(coalesce((ex ->> 'batch_size')::int, 512), 1), 10000),
      'flush_interval_seconds', least(greatest(coalesce((ex ->> 'flush_interval_seconds')::int, 15), 1), 3600),
      'allow_private_endpoint', coalesce((ex ->> 'allow_private_endpoint')::boolean, false),
      'auth_header_name', CASE WHEN coalesce(ex ->> 'auth_header_name', '') ~ '^[a-z][a-z0-9-]{0,63}$'
        THEN ex ->> 'auth_header_name' ELSE 'authorization' END,
      'max_attempts', least(greatest(coalesce((ex ->> 'max_attempts')::int, 5), 1), 10)),
    'retention_days', least(greatest(coalesce((v ->> 'retention_days')::int, 14), 1), 365),
    'max_buffer_spans', least(greatest(coalesce((v ->> 'max_buffer_spans')::int, 5000), 10), 100000),
    'config_refresh_seconds', least(greatest(coalesce((v ->> 'config_refresh_seconds')::int, 30), 5), 3600),
    'red', jsonb_build_object('enabled', coalesce((red ->> 'enabled')::boolean, true)),
    'slo', jsonb_build_object(
      'enabled', coalesce((slo ->> 'enabled')::boolean, true),
      'evaluation_interval_minutes', least(greatest(coalesce((slo ->> 'evaluation_interval_minutes')::int, 5), 1), 1440),
      'window_hours', least(greatest(coalesce((slo ->> 'window_hours')::int, 24), 1), 720),
      'fast_window_minutes', least(greatest(coalesce((slo ->> 'fast_window_minutes')::int, 60), 5), 1440),
      'slow_window_hours', least(greatest(coalesce((slo ->> 'slow_window_hours')::int, 6), 1), 168),
      'availability_target_percent', least(greatest(coalesce((slo ->> 'availability_target_percent')::numeric, 99.9), 50), 99.999),
      'p95_target_ms', least(greatest(coalesce((slo ->> 'p95_target_ms')::int, 1000), 10), 600000),
      'job_success_target_percent', least(greatest(coalesce((slo ->> 'job_success_target_percent')::numeric, 99), 50), 99.999),
      'connector_freshness_target_percent', least(greatest(coalesce((slo ->> 'connector_freshness_target_percent')::numeric, 95), 50), 99.999),
      'connector_max_age_hours', least(greatest(coalesce((slo ->> 'connector_max_age_hours')::int, 48), 1), 720),
      'min_samples', least(greatest(coalesce((slo ->> 'min_samples')::int, 20), 1), 1000000),
      'burn_warning_threshold', least(greatest(coalesce((slo ->> 'burn_warning_threshold')::numeric, 1), 0.1), 100),
      'burn_breach_threshold', least(greatest(coalesce((slo ->> 'burn_breach_threshold')::numeric, 2), 0.1), 1000),
      'alert_repeat_hours', least(greatest(coalesce((slo ->> 'alert_repeat_hours')::int, 4), 1), 720),
      'notify_admins', coalesce((slo ->> 'notify_admins')::boolean, true),
      'emit_outbox_events', coalesce((slo ->> 'emit_outbox_events')::boolean, true)),
    'correlation', jsonb_build_object(
      'propagate_traceparent', coalesce((corr ->> 'propagate_traceparent')::boolean, true),
      'link_request_id', coalesce((corr ->> 'link_request_id')::boolean, true)));
END $$;

-- The span flush door: only the signed otel_flush job. Invalid rows are
-- skipped, never stored; a repeat flush of the same span inserts nothing.
CREATE OR REPLACE FUNCTION otel_record_batch(p jsonb) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s jsonb; inserted integer := 0; one integer;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'otel_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The OpenTelemetry span flush runs only as its own background job.';
  END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR jsonb_typeof(p -> 'spans') <> 'array' THEN
    RETURN 0;
  END IF;
  FOR s IN SELECT value FROM jsonb_array_elements(p -> 'spans') LIMIT 10000 LOOP
   BEGIN
    CONTINUE WHEN coalesce(s ->> 'trace_id', '') !~ '^[0-9a-f]{32}$'
      OR coalesce(s ->> 'span_id', '') !~ '^[0-9a-f]{16}$'
      OR ((s ->> 'parent_span_id') IS NOT NULL AND (s ->> 'parent_span_id') !~ '^[0-9a-f]{16}$')
      OR char_length(coalesce(s ->> 'name', '')) NOT BETWEEN 1 AND 200
      OR coalesce(s ->> 'kind', '') NOT IN ('server', 'client', 'producer', 'consumer', 'internal')
      OR coalesce(s ->> 'status', '') NOT IN ('ok', 'error', 'unset')
      OR coalesce((s ->> 'duration_ms')::numeric, -1) < 0
      OR (s ->> 'start_unix_ms') IS NULL;
    INSERT INTO public.otel_spans
      (trace_id, span_id, parent_span_id, name, kind, start_at, duration_ms,
       status, attributes, links, request_id, job_run_id, connector_key, dlq_item_id)
    VALUES (s ->> 'trace_id', s ->> 'span_id', s ->> 'parent_span_id',
      s ->> 'name', s ->> 'kind',
      to_timestamp((s ->> 'start_unix_ms')::numeric / 1000),
      (s ->> 'duration_ms')::numeric, s ->> 'status',
      CASE WHEN jsonb_typeof(s -> 'attributes') = 'object' THEN s -> 'attributes' ELSE '{}'::jsonb END,
      CASE WHEN jsonb_typeof(s -> 'links') = 'array' THEN s -> 'links' ELSE '[]'::jsonb END,
      nullif(left(coalesce(s ->> 'request_id', ''), 128), ''),
      nullif(left(coalesce(s ->> 'job_run_id', ''), 128), ''),
      nullif(left(coalesce(s ->> 'connector_key', ''), 128), ''),
      nullif(left(coalesce(s ->> 'dlq_item_id', ''), 128), ''))
    ON CONFLICT (trace_id, span_id) DO NOTHING;
    GET DIAGNOSTICS one = ROW_COUNT;
    inserted := inserted + one;
   EXCEPTION WHEN OTHERS THEN
    NULL; -- one malformed span never loses the rest of the batch
   END;
  END LOOP;
  RETURN inserted;
END $$;

-- SLO observations from the tables that already own the facts. Fast and slow
-- windows of good/total per SLO; the evaluator (TypeScript, unit-tested)
-- turns them into burn rates. Connector freshness is a current-state ratio,
-- so both windows read the same snapshot.
CREATE OR REPLACE FUNCTION slo_observations_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.otel_cfg() -> 'slo';
  fast_min integer := (cfg ->> 'fast_window_minutes')::int;
  slow_h integer := (cfg ->> 'slow_window_hours')::int;
  p95_target numeric := (cfg ->> 'p95_target_ms')::numeric;
  conn_age_h integer := (cfg ->> 'connector_max_age_hours')::int;
  result jsonb;
BEGIN
  IF NOT (public.app_ctx() ->> 'via' = 'job'
          AND public.app_ctx_get('job_name') IN ('slo_evaluator', 'otel_flush'))
     AND NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH perf AS (
    SELECT
      count(*) FILTER (WHERE at >= now() - make_interval(mins => fast_min))::int AS fast_total,
      count(*) FILTER (WHERE at >= now() - make_interval(mins => fast_min) AND status_class < 5)::int AS fast_good,
      count(*) FILTER (WHERE at >= now() - make_interval(hours => slow_h))::int AS slow_total,
      count(*) FILTER (WHERE at >= now() - make_interval(hours => slow_h) AND status_class < 5)::int AS slow_good,
      count(*) FILTER (WHERE at >= now() - make_interval(mins => fast_min) AND total_ms <= p95_target)::int AS fast_within,
      count(*) FILTER (WHERE at >= now() - make_interval(hours => slow_h) AND total_ms <= p95_target)::int AS slow_within,
      percentile_cont(0.95) WITHIN GROUP (ORDER BY total_ms)
        FILTER (WHERE at >= now() - make_interval(hours => slow_h)) AS p95_ms
    FROM public.api_perf_samples WHERE sampled
  ), jobs AS (
    SELECT
      (SELECT count(*) FROM public.job_runs
        WHERE finished_at >= now() - make_interval(mins => fast_min) AND outcome IN ('ok', 'failed'))
      + (SELECT count(*) FROM public.durable_jobs
        WHERE coalesce(completed_at, dead_at) >= now() - make_interval(mins => fast_min)
          AND status IN ('succeeded', 'dead')) AS fast_total,
      (SELECT count(*) FROM public.job_runs
        WHERE finished_at >= now() - make_interval(mins => fast_min) AND outcome = 'ok')
      + (SELECT count(*) FROM public.durable_jobs
        WHERE completed_at >= now() - make_interval(mins => fast_min) AND status = 'succeeded') AS fast_good,
      (SELECT count(*) FROM public.job_runs
        WHERE finished_at >= now() - make_interval(hours => slow_h) AND outcome IN ('ok', 'failed'))
      + (SELECT count(*) FROM public.durable_jobs
        WHERE coalesce(completed_at, dead_at) >= now() - make_interval(hours => slow_h)
          AND status IN ('succeeded', 'dead')) AS slow_total,
      (SELECT count(*) FROM public.job_runs
        WHERE finished_at >= now() - make_interval(hours => slow_h) AND outcome = 'ok')
      + (SELECT count(*) FROM public.durable_jobs
        WHERE completed_at >= now() - make_interval(hours => slow_h) AND status = 'succeeded') AS slow_good
  ), conn AS (
    SELECT count(*)::int AS total,
      count(*) FILTER (WHERE last_seen_at IS NOT NULL
        AND last_seen_at >= now() - make_interval(hours => conn_age_h))::int AS fresh
    FROM public.pmo_connectors WHERE state = 'active'
  )
  SELECT jsonb_build_object(
    'at', now(),
    'observations', jsonb_build_array(
      jsonb_build_object('key', 'availability',
        'target_percent', (cfg ->> 'availability_target_percent')::numeric,
        'fast', jsonb_build_object('good', perf.fast_good, 'total', perf.fast_total),
        'slow', jsonb_build_object('good', perf.slow_good, 'total', perf.slow_total),
        'value', CASE WHEN perf.slow_total > 0
          THEN round(100.0 * perf.slow_good / perf.slow_total, 4) END),
      jsonb_build_object('key', 'latency_p95',
        'target_percent', (cfg ->> 'availability_target_percent')::numeric,
        'fast', jsonb_build_object('good', perf.fast_within, 'total', perf.fast_total),
        'slow', jsonb_build_object('good', perf.slow_within, 'total', perf.slow_total),
        'value', CASE WHEN perf.p95_ms IS NOT NULL THEN round(perf.p95_ms::numeric, 2) END,
        'p95_target_ms', p95_target),
      jsonb_build_object('key', 'job_success',
        'target_percent', (cfg ->> 'job_success_target_percent')::numeric,
        'fast', jsonb_build_object('good', jobs.fast_good, 'total', jobs.fast_total),
        'slow', jsonb_build_object('good', jobs.slow_good, 'total', jobs.slow_total),
        'value', CASE WHEN jobs.slow_total > 0
          THEN round(100.0 * jobs.slow_good / jobs.slow_total, 4) END),
      jsonb_build_object('key', 'connector_freshness',
        'target_percent', (cfg ->> 'connector_freshness_target_percent')::numeric,
        'fast', jsonb_build_object('good', conn.fresh, 'total', conn.total),
        'slow', jsonb_build_object('good', conn.fresh, 'total', conn.total),
        'value', CASE WHEN conn.total > 0
          THEN round(100.0 * conn.fresh / conn.total, 4) END)))
  INTO result FROM perf, jobs, conn;
  RETURN result;
END $$;

-- Record one evaluation: lock the state row, derive the transition from the
-- STORED previous state (a racing evaluator cannot double-emit), persist
-- history, alert through notify_admins at most once per repeat window, and
-- emit the transition into the ONE automation outbox with the canonical
-- dedupe key. Echo guard: a payload claiming an slo.* source/event as its
-- origin is refused, so an automation flow reacting to slo.breached can
-- never loop back into the evaluator.
CREATE OR REPLACE FUNCTION slo_record_evaluation(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.otel_cfg();
  slo_cfg jsonb := cfg -> 'slo';
  k text := p ->> 'key';
  next_state text := p ->> 'state';
  prev_state text;
  ev text;
  dedupe text;
  st public.slo_state;
  notify boolean := false;
  emitted jsonb := NULL;
BEGIN
  IF NOT (public.app_ctx() ->> 'via' = 'job'
          AND public.app_ctx_get('job_name') = 'slo_evaluator')
     AND NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p ->> 'origin_source', '') IN ('slo', 'slo_evaluator')
     OR coalesce(p ->> 'origin_event', '') LIKE 'slo.%' THEN
    RETURN jsonb_build_object('status', 'echo_suppressed', 'key', k);
  END IF;
  IF k NOT IN ('availability', 'latency_p95', 'job_success', 'connector_freshness')
     OR next_state NOT IN ('ok', 'warning', 'breached', 'insufficient_data') THEN
    RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'check_violation';
  END IF;

  INSERT INTO public.slo_state (key, state, target_percent)
  VALUES (k, 'insufficient_data', coalesce((p ->> 'target_percent')::numeric, 99.9))
  ON CONFLICT (key) DO NOTHING;
  SELECT * INTO st FROM public.slo_state WHERE key = k FOR UPDATE;
  prev_state := st.state;

  ev := CASE
    WHEN prev_state = next_state THEN NULL
    WHEN next_state = 'breached' THEN 'slo.breached'
    WHEN next_state = 'warning' AND prev_state <> 'breached' THEN 'slo.burn_warning'
    WHEN next_state = 'ok' AND prev_state IN ('warning', 'breached') THEN 'slo.recovered'
    ELSE NULL END;
  IF ev IS NOT NULL THEN
    dedupe := 'slo:' || k || ':' || ev || ':'
      || floor(extract(epoch FROM now()) / (greatest((slo_cfg ->> 'evaluation_interval_minutes')::int, 1) * 60))::bigint;
  END IF;

  UPDATE public.slo_state SET
    state = next_state,
    target_percent = coalesce((p ->> 'target_percent')::numeric, target_percent),
    value = (p ->> 'value')::numeric,
    burn_rate_fast = (p ->> 'burn_rate_fast')::numeric,
    burn_rate_slow = (p ->> 'burn_rate_slow')::numeric,
    samples_fast = coalesce((p ->> 'samples_fast')::int, 0),
    samples_slow = coalesce((p ->> 'samples_slow')::int, 0),
    detail = CASE WHEN jsonb_typeof(p -> 'detail') = 'object' THEN p -> 'detail' ELSE '{}'::jsonb END,
    state_since = CASE WHEN prev_state <> next_state THEN now() ELSE state_since END,
    last_evaluated_at = now(),
    last_event = coalesce(ev, last_event)
  WHERE key = k
  RETURNING * INTO st;

  INSERT INTO public.slo_evaluations
    (key, prev_state, state, target_percent, value, burn_rate_fast, burn_rate_slow,
     samples_fast, samples_slow, event, dedupe_key)
  VALUES (k, prev_state, next_state, st.target_percent, st.value,
    st.burn_rate_fast, st.burn_rate_slow, st.samples_fast, st.samples_slow, ev, dedupe);

  -- Burn-rate alert to admins: on entering warning/breached, then at most
  -- once per alert_repeat_hours while it stays open. Recovery notifies once.
  notify := coalesce((slo_cfg ->> 'notify_admins')::boolean, true) AND ev IS NOT NULL
    AND (ev = 'slo.recovered'
         OR st.last_notified_at IS NULL
         OR st.last_notified_at <= now() - make_interval(hours => (slo_cfg ->> 'alert_repeat_hours')::int)
         OR prev_state NOT IN ('warning', 'breached'));
  IF notify THEN
    BEGIN
      IF to_regprocedure('public.notify_admins(text,text,uuid,text,text,text)') IS NOT NULL THEN
        PERFORM public.notify_admins(ev, 'slo_state', NULL,
          'SLO ' || k || ': ' || ev,
          'Burn rate fast ' || coalesce(st.burn_rate_fast::text, 'n/a')
            || ', slow ' || coalesce(st.burn_rate_slow::text, 'n/a')
            || ' against target ' || st.target_percent || '%. Open the Automation Control Tower.',
          '/admin/settings/alerts/automation');
      END IF;
      UPDATE public.slo_state SET last_notified_at = now() WHERE key = k;
    EXCEPTION WHEN OTHERS THEN notify := false;
    END;
  END IF;

  -- The ONE outbox: dedupe_key is unique there, so a repeat emit of this
  -- occurrence inserts nothing; with the orchestration switches off the
  -- intake is a no-op and nothing is lost (the state row is the record).
  IF ev IS NOT NULL AND coalesce((slo_cfg ->> 'emit_outbox_events')::boolean, true) THEN
    BEGIN
      emitted := public.automation_emit_event('slo', ev,
        jsonb_build_object(
          'subject_id', 'slo:' || k, 'target', 'slo:' || k,
          'occurrence_key', dedupe,
          'slo_key', k, 'event', ev, 'prev_state', prev_state, 'state', next_state,
          'target_percent', st.target_percent, 'value', st.value,
          'burn_rate_fast', st.burn_rate_fast, 'burn_rate_slow', st.burn_rate_slow,
          'samples_fast', st.samples_fast, 'samples_slow', st.samples_slow,
          'label_en', 'SLO ' || k || ': ' || ev,
          'label_ar', 'مستوى الخدمة ' || k || ': ' || ev,
          'link', '/admin/settings/alerts/automation'),
        dedupe);
    EXCEPTION WHEN OTHERS THEN
      emitted := jsonb_build_object('status', 'emit_failed');
    END;
  END IF;

  -- Audit row only with a signed-in actor (log_audit_write refuses a bare
  -- job); a job evaluation's record is its slo_evaluations history row.
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write('slo_evaluation', 'slo_state', k, NULL,
      jsonb_build_object('prev_state', prev_state, 'state', next_state, 'event', ev,
        'burn_rate_fast', st.burn_rate_fast, 'burn_rate_slow', st.burn_rate_slow,
        'notified', notify), NULL);
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'key', k, 'prev_state', prev_state,
    'state', next_state, 'event', ev, 'dedupe_key', dedupe,
    'notified', notify, 'outbox', emitted);
END $$;

-- Widen the ONE intake's event-name validation so dotted event names
-- (slo.breached) are accepted beside the existing underscored ones. Patched
-- in place from the live definition; source names stay underscored.
DO $$
DECLARE def text; fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['automation_emit_event(text,text,jsonb,text)',
                            'automation_emit_dispatch(text,text,jsonb,text)'] LOOP
    def := pg_get_functiondef(('public.' || fn)::regprocedure);
    IF position('coalesce(p_event, '''') !~ ''^[a-z][a-z0-9_.]{1,60}$''' IN def) = 0 THEN
      IF position('coalesce(p_event, '''') !~ ''^[a-z][a-z0-9_]{1,60}$''' IN def) = 0 THEN
        RAISE EXCEPTION '%: event validation anchor was not found', fn;
      END IF;
      def := replace(def,
        'coalesce(p_event, '''') !~ ''^[a-z][a-z0-9_]{1,60}$''',
        'coalesce(p_event, '''') !~ ''^[a-z][a-z0-9_.]{1,60}$''');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- Sealed exporter secret doors (item 39): set/clear are admin.settings
-- edit + reason + audit (the envelope itself is never audited or returned);
-- the envelope reader serves only an admin edit context (test-connection)
-- or the signed otel_flush job (export + automation-outbox retry).
CREATE OR REPLACE FUNCTION otel_exporter_secret_set(p_envelope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_envelope, '') !~ '^v2:[A-Za-z0-9_-]{1,40}:v1:[A-Za-z0-9_-]+$'
     OR char_length(coalesce(p_reason, '')) < 3 THEN
    RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.secret_store (secret_key, secret_enc, key_id, rotated_at, updated_at, updated_by)
  VALUES ('observability.otel_exporter', p_envelope,
    substring(p_envelope from '^v2:([A-Za-z0-9_-]{1,40}):'), now(), now(), NULL)
  ON CONFLICT (secret_key) DO UPDATE SET secret_enc = EXCLUDED.secret_enc,
    key_id = EXCLUDED.key_id, rotated_at = now(),
    updated_at = now(), updated_by = EXCLUDED.updated_by;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('otel_exporter_secret_set', 'slo_state', NULL,
    jsonb_build_object('secret_configured', true), p_reason);
  RETURN jsonb_build_object('secret_configured', true);
END $$;

CREATE OR REPLACE FUNCTION otel_exporter_secret_clear(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF char_length(coalesce(p_reason, '')) < 3 THEN
    RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public.secret_store WHERE secret_key = 'observability.otel_exporter';
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('otel_exporter_secret_clear', 'slo_state', NULL,
    jsonb_build_object('secret_configured', false), p_reason);
  RETURN jsonb_build_object('secret_configured', false);
END $$;

CREATE OR REPLACE FUNCTION otel_exporter_secret_envelope() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e text;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit')
     AND NOT (public.app_ctx() ->> 'via' = 'job'
       AND public.app_ctx_get('job_name') = 'otel_flush') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT secret_enc INTO e FROM public.secret_store WHERE secret_key = 'observability.otel_exporter';
  RETURN e;
END $$;

-- Admin read model: settings, SLO state, recent evaluations, recent root
-- traces and dead-letter counts, for Settings > Observability and the
-- Automation Tower burn-rate section.
CREATE OR REPLACE FUNCTION otel_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'settings', public.otel_cfg(),
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'exporter_secret', jsonb_build_object(
      'configured', EXISTS (SELECT 1 FROM public.secret_store
        WHERE secret_key = 'observability.otel_exporter' AND secret_enc IS NOT NULL),
      'updated_at', (SELECT updated_at FROM public.secret_store
        WHERE secret_key = 'observability.otel_exporter')),
    'slo', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.key) FROM (
        SELECT key, state, target_percent, value, burn_rate_fast, burn_rate_slow,
               samples_fast, samples_slow, detail, state_since, last_evaluated_at,
               last_notified_at, last_event
          FROM public.slo_state) x), '[]'::jsonb),
    'evaluations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.at DESC) FROM (
        SELECT key, prev_state, state, value, burn_rate_fast, burn_rate_slow, event, at
          FROM public.slo_evaluations ORDER BY at DESC LIMIT 50) x), '[]'::jsonb),
    'traces', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.start_at DESC) FROM (
        SELECT s.trace_id, s.name, s.kind, s.start_at, s.duration_ms, s.status,
               s.request_id, s.job_run_id, s.connector_key, s.dlq_item_id,
               (SELECT count(*) FROM public.otel_spans c WHERE c.trace_id = s.trace_id)::int AS spans
          FROM public.otel_spans s WHERE s.parent_span_id IS NULL
         ORDER BY s.start_at DESC LIMIT 50) x), '[]'::jsonb),
    'counts', jsonb_build_object(
      'spans_24h', (SELECT count(*) FROM public.otel_spans WHERE start_at >= now() - interval '24 hours'),
      'error_spans_24h', (SELECT count(*) FROM public.otel_spans
        WHERE start_at >= now() - interval '24 hours' AND status = 'error'),
      'dlq_durable_dead', (SELECT count(*) FROM public.durable_jobs WHERE status = 'dead'),
      'dlq_outbox_dead', (SELECT count(*) FROM public.automation_event_outbox WHERE status = 'dead'),
      'slo_open_alerts', (SELECT count(*) FROM public.slo_state WHERE state IN ('warning', 'breached'))));
END $$;

-- One trace end to end, with its correlation links resolved.
CREATE OR REPLACE FUNCTION otel_trace_json(p_trace_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce(p_trace_id, '') !~ '^[0-9a-f]{32}$' THEN
    RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN jsonb_build_object(
    'trace_id', p_trace_id,
    'spans', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.start_at, x.span_id) FROM (
        SELECT span_id, parent_span_id, name, kind, start_at, duration_ms, status,
               attributes, links, request_id, job_run_id, connector_key, dlq_item_id
          FROM public.otel_spans WHERE trace_id = p_trace_id) x), '[]'::jsonb),
    'links', jsonb_build_object(
      'request_ids', coalesce((SELECT jsonb_agg(DISTINCT request_id) FROM public.otel_spans
        WHERE trace_id = p_trace_id AND request_id IS NOT NULL), '[]'::jsonb),
      'job_run_ids', coalesce((SELECT jsonb_agg(DISTINCT job_run_id) FROM public.otel_spans
        WHERE trace_id = p_trace_id AND job_run_id IS NOT NULL), '[]'::jsonb),
      'connector_keys', coalesce((SELECT jsonb_agg(DISTINCT connector_key) FROM public.otel_spans
        WHERE trace_id = p_trace_id AND connector_key IS NOT NULL), '[]'::jsonb),
      'dlq_item_ids', coalesce((SELECT jsonb_agg(DISTINCT dlq_item_id) FROM public.otel_spans
        WHERE trace_id = p_trace_id AND dlq_item_id IS NOT NULL), '[]'::jsonb)));
END $$;

-- Root traces, cursor-paginated (package 40, point 6): newest first, the
-- cursor is the last start_at served; next_cursor is null on the last page.
CREATE OR REPLACE FUNCTION otel_traces_page(p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := least(greatest(coalesce(p_limit, 50), 1), 500);
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.start_at DESC) FROM (
        SELECT s.trace_id, s.name, s.kind, s.start_at, s.duration_ms, s.status,
               s.request_id, s.job_run_id, s.connector_key, s.dlq_item_id,
               (SELECT count(*) FROM public.otel_spans c WHERE c.trace_id = s.trace_id)::int AS spans
          FROM public.otel_spans s
         WHERE s.parent_span_id IS NULL
           AND (p_before IS NULL OR s.start_at < p_before)
         ORDER BY s.start_at DESC LIMIT lim) x), '[]'::jsonb),
    'next_cursor', (SELECT min(start_at)::text FROM (
        SELECT s.start_at FROM public.otel_spans s
         WHERE s.parent_span_id IS NULL
           AND (p_before IS NULL OR s.start_at < p_before)
         ORDER BY s.start_at DESC LIMIT lim) y
       WHERE (SELECT count(*) FROM public.otel_spans s2
               WHERE s2.parent_span_id IS NULL
                 AND (p_before IS NULL OR s2.start_at < p_before)) > lim));
END $$;

-- The health word for GET /health (no session, one word only): disabled
-- while the feature flag is off, else the worst open SLO state.
CREATE OR REPLACE FUNCTION slo_health_word() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN NOT coalesce((public.otel_cfg() ->> 'enabled')::boolean, false) THEN 'disabled'
    WHEN EXISTS (SELECT 1 FROM public.slo_state WHERE state = 'breached') THEN 'breached'
    WHEN EXISTS (SELECT 1 FROM public.slo_state WHERE state = 'warning') THEN 'warning'
    ELSE 'ok' END
$$;

-- Retention purge, job-only, beside the existing log/perf purges.
CREATE OR REPLACE FUNCTION otel_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE days integer := (public.otel_cfg() ->> 'retention_days')::int; n bigint; m bigint;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') NOT IN ('otel_flush', 'slo_evaluator', 'log_purge') THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.otel_spans WHERE start_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.slo_evaluations WHERE at < now() - make_interval(days => greatest(days, 30));
  GET DIAGNOSTICS m = ROW_COUNT;
  DELETE FROM public.automation_event_outbox
   WHERE source = 'observability' AND event = 'otlp_export_retry'
     AND status = 'done' AND processed_at < now() - make_interval(days => days);
  RETURN n + m;
END $$;

-- OTLP export retry on the ONE automation_event_outbox (item 79): a failed
-- batch is an observability/otlp_export_retry occurrence in the same table
-- the automation flows drain, partitioned by source/event. The partition
-- trigger pins available_at to infinity while the row is pending, so the
-- flow drain (which only takes due rows, in every version 4297/4298/99994/
-- 999998) can never dispatch it to flows and mark it done without an
-- export; the ObservabilityService consumer claims it by
-- subject.next_attempt_at instead. Admin/auto dead-letter replay re-queues
-- the row into that same consumer. Attempts, backoff and the dead letter
-- live on the row; the payload is scrubbed on completion and kept on the
-- dead letter for replay. Only the signed otel_flush job may call the doors.
CREATE OR REPLACE FUNCTION otel_export_retry_partition() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.source = 'observability' AND NEW.event = 'otlp_export_retry'
     AND NEW.status = 'pending' THEN
    NEW.available_at := 'infinity'::timestamptz;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS automation_event_outbox_otel_retry_partition
  ON public.automation_event_outbox;
CREATE TRIGGER automation_event_outbox_otel_retry_partition
  BEFORE INSERT OR UPDATE OF status, available_at, source, event
  ON public.automation_event_outbox
  FOR EACH ROW EXECUTE FUNCTION public.otel_export_retry_partition();

CREATE OR REPLACE FUNCTION otel_export_retry_enqueue(p_dedupe text, p_subject jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE subj jsonb; v_seq bigint; v_status text;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'otel_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'OTLP export retry runs only as the otel_flush background job.';
  END IF;
  IF coalesce(p_dedupe, '') !~ '^otel-export:[0-9a-f]{64}$'
     OR p_subject IS NULL OR jsonb_typeof(p_subject) <> 'object'
     OR jsonb_typeof(p_subject -> 'traces') <> 'string'
     OR jsonb_typeof(p_subject -> 'metrics') <> 'string' THEN
    RAISE EXCEPTION 'validation_failed' USING ERRCODE = 'check_violation';
  END IF;
  subj := (p_subject - 'claimed_until') || jsonb_build_object(
    'max_attempts', least(greatest(coalesce((p_subject ->> 'max_attempts')::int, 5), 1), 10),
    'next_attempt_at', to_jsonb(now() + interval '60 seconds'));
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, available_at)
  VALUES (p_dedupe, 'observability', 'otlp_export_retry', subj,
    public.automation_event_subject_key(subj, p_dedupe), 'infinity'::timestamptz)
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING seq INTO v_seq;
  IF v_seq IS NOT NULL THEN
    v_status := 'queued';
  ELSE
    UPDATE public.automation_event_outbox
       SET status = 'pending', attempts = 0, subject = subj,
           available_at = 'infinity'::timestamptz, last_error = NULL,
           result = NULL, processed_at = NULL, updated_at = now()
     WHERE dedupe_key = p_dedupe AND status <> 'pending'
    RETURNING seq INTO v_seq;
    IF v_seq IS NOT NULL THEN
      v_status := 'requeued';
    ELSE
      SELECT seq INTO v_seq FROM public.automation_event_outbox
       WHERE dedupe_key = p_dedupe;
      v_status := 'duplicate';
    END IF;
  END IF;
  RETURN jsonb_build_object('status', v_status, 'seq', v_seq,
    'source', 'observability', 'event', 'otlp_export_retry');
END $$;

CREATE OR REPLACE FUNCTION otel_export_retry_claim(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE claimed jsonb;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'otel_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'OTLP export retry runs only as the otel_flush background job.';
  END IF;
  WITH due AS (
    SELECT x.id FROM public.automation_event_outbox x
     WHERE x.source = 'observability' AND x.event = 'otlp_export_retry'
       AND x.status = 'pending'
       AND (CASE WHEN x.subject ->> 'next_attempt_at' ~ '^[0-9]{4}-'
              THEN (x.subject ->> 'next_attempt_at')::timestamptz
              ELSE x.created_at END) <= now()
       AND (CASE WHEN x.subject ->> 'claimed_until' ~ '^[0-9]{4}-'
              THEN (x.subject ->> 'claimed_until')::timestamptz
              ELSE '-infinity'::timestamptz END) <= now()
     ORDER BY x.seq
     LIMIT least(greatest(coalesce(p_limit, 10), 1), 50)
     FOR UPDATE SKIP LOCKED
  ), upd AS (
    UPDATE public.automation_event_outbox x
       SET attempts = x.attempts + 1,
           subject = x.subject || jsonb_build_object(
             'claimed_until', to_jsonb(now() + interval '5 minutes')),
           updated_at = now()
      FROM due WHERE x.id = due.id
    RETURNING x.id, x.attempts, x.subject, x.seq
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', id, 'attempts', attempts, 'subject', subject) ORDER BY seq),
         '[]'::jsonb)
    INTO claimed FROM upd;
  RETURN claimed;
END $$;

CREATE OR REPLACE FUNCTION otel_export_retry_complete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'otel_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'OTLP export retry runs only as the otel_flush background job.';
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'done', processed_at = now(), updated_at = now(),
         last_error = NULL,
         result = jsonb_build_object('status', 'exported'),
         subject = (subject - 'traces' - 'metrics' - 'logs' - 'spans'
                    - 'claimed_until' - 'next_attempt_at')
                   || jsonb_build_object('completed', true)
   WHERE id = p_id AND source = 'observability'
     AND event = 'otlp_export_retry' AND status = 'pending';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('status', CASE WHEN n = 1 THEN 'done' ELSE 'not_pending' END);
END $$;

CREATE OR REPLACE FUNCTION otel_export_retry_fail(
  p_id uuid, p_error text, p_refused boolean, p_backoff_seconds integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE o public.automation_event_outbox; max_att integer; err text;
BEGIN
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'otel_flush' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'OTLP export retry runs only as the otel_flush background job.';
  END IF;
  SELECT * INTO o FROM public.automation_event_outbox
   WHERE id = p_id AND source = 'observability'
     AND event = 'otlp_export_retry' AND status = 'pending'
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_pending');
  END IF;
  max_att := least(greatest(coalesce((o.subject ->> 'max_attempts')::int, 5), 1), 10);
  err := left(coalesce(nullif(btrim(p_error), ''), 'unknown'), 500);
  IF coalesce(p_refused, false) OR o.attempts >= max_att THEN
    UPDATE public.automation_event_outbox
       SET status = 'dead', processed_at = now(), updated_at = now(),
           last_error = err,
           result = jsonb_build_object('status', 'dead', 'error', err),
           subject = subject - 'claimed_until'
     WHERE id = o.id;
    RETURN jsonb_build_object('status', 'dead', 'attempts', o.attempts);
  END IF;
  UPDATE public.automation_event_outbox
     SET available_at = 'infinity'::timestamptz, updated_at = now(),
         last_error = err,
         subject = (subject - 'claimed_until') || jsonb_build_object(
           'next_attempt_at', to_jsonb(now() + make_interval(
             secs => least(greatest(coalesce(p_backoff_seconds, 60), 60), 3600))))
   WHERE id = o.id;
  RETURN jsonb_build_object('status', 'retry', 'attempts', o.attempts);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['otel_cfg()', 'otel_record_batch(jsonb)',
    'slo_observations_json()', 'slo_record_evaluation(jsonb)',
    'otel_dashboard_json()', 'otel_trace_json(text)', 'otel_traces_page(timestamptz,integer)', 'otel_purge()', 'slo_health_word()',
    'otel_exporter_secret_set(text, text)', 'otel_exporter_secret_clear(text)',
    'otel_exporter_secret_envelope()',
    'otel_export_retry_enqueue(text,jsonb)', 'otel_export_retry_claim(integer)',
    'otel_export_retry_complete(uuid)',
    'otel_export_retry_fail(uuid,text,boolean,integer)',
    'otel_export_retry_partition()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION otel_cfg(), otel_record_batch(jsonb), '
      || 'slo_observations_json(), slo_record_evaluation(jsonb), otel_dashboard_json(), '
      || 'otel_trace_json(text), otel_traces_page(timestamptz,integer), otel_purge(), slo_health_word(), '
      || 'otel_exporter_secret_set(text, text), otel_exporter_secret_clear(text), '
      || 'otel_exporter_secret_envelope(), '
      || 'otel_export_retry_enqueue(text,jsonb), otel_export_retry_claim(integer), '
      || 'otel_export_retry_complete(uuid), otel_export_retry_fail(uuid,text,boolean,integer) TO sham_app, sham_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION otel_cfg(), otel_record_batch(jsonb), '
      || 'slo_observations_json(), slo_record_evaluation(jsonb), otel_dashboard_json(), '
      || 'otel_trace_json(text), otel_traces_page(timestamptz,integer), otel_purge(), slo_health_word(), '
      || 'otel_exporter_secret_set(text, text), otel_exporter_secret_clear(text), '
      || 'otel_exporter_secret_envelope(), '
      || 'otel_export_retry_enqueue(text,jsonb), otel_export_retry_claim(integer), '
      || 'otel_export_retry_complete(uuid), otel_export_retry_fail(uuid,text,boolean,integer) TO sham_app';
  END IF;
END $$;

-- Data reset coverage: spans and SLO state/history are operational records
-- (KEEP, like api perf samples and silent-failure alerts).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''otel_spans''' IN def) = 0 THEN
    IF position('''automation_silent_alerts''' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: automation_silent_alerts anchor was not found';
    END IF;
    def := replace(def, '''automation_silent_alerts''',
      '''automation_silent_alerts'', ''otel_spans'', ''slo_state'', ''slo_evaluations''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.otel_spans, public.slo_state, public.slo_evaluations TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('otel_slo_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'observability.otel_slo', 'enabled', false,
    'job', 'slo_evaluator', 'job_seeded_active', false,
    'slos', jsonb_build_array('availability', 'latency_p95', 'job_success', 'connector_freshness')),
  'OpenTelemetry tracing, RED metrics and SLO burn-rate alerts over the existing surfaces, feature flag OFF by default (migration 999698, item 79).');
