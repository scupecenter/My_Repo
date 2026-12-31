-- 202612312321_feat27_time_series_store (FEAT-27): high-volume time
-- series store for telemetry, KPI and alarm data. One pattern for
-- FEAT-07 KPI, FEAT-11 energy and the O&M telemetry carrier: monthly
-- range partitions on observed_at, a BRIN index on time in every
-- partition, hourly and daily roll-up tables, a daily BI feed view and
-- retention by tier (raw partitions drop on schedule, hourly and daily
-- roll-ups expire by their own tier). A one-year daily chart reads the
-- daily roll-up, never the raw points. Settings
-- telemetry.timeseries OFF by default; activation is data entry only.
-- Mirror: apps/api/prisma/migrations/202612312321_feat27_time_series_store/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.ts_series (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  source_kind text NOT NULL
    CHECK (source_kind IN ('telemetry','kpi','alarm','meter','energy')),
  subject_kind text NOT NULL DEFAULT 'asset',
  unit text NOT NULL DEFAULT '',
  retention_days int NOT NULL DEFAULT 400 CHECK (retention_days BETWEEN 30 AND 3650),
  rollup_enabled boolean NOT NULL DEFAULT true,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','paused')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.ts_points (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  series_code text NOT NULL REFERENCES public.ts_series(code) ON DELETE RESTRICT,
  subject_ref text NOT NULL DEFAULT '',
  observed_at timestamptz NOT NULL,
  value numeric NOT NULL,
  quality text NOT NULL DEFAULT 'good' CHECK (quality IN ('good','suspect','bad')),
  source_ref text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (observed_at, id),
  UNIQUE (series_code, subject_ref, observed_at, source_ref))
  PARTITION BY RANGE (observed_at);

CREATE TABLE IF NOT EXISTS public.ts_rollup_hourly (
  series_code text NOT NULL, subject_ref text NOT NULL DEFAULT '',
  bucket_start timestamptz NOT NULL,
  points_count bigint NOT NULL DEFAULT 0, value_sum numeric NOT NULL DEFAULT 0,
  value_min numeric, value_max numeric, value_avg numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (series_code, subject_ref, bucket_start));
CREATE TABLE IF NOT EXISTS public.ts_rollup_daily (
  series_code text NOT NULL, subject_ref text NOT NULL DEFAULT '',
  bucket_day date NOT NULL,
  points_count bigint NOT NULL DEFAULT 0, value_sum numeric NOT NULL DEFAULT 0,
  value_min numeric, value_max numeric, value_avg numeric,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (series_code, subject_ref, bucket_day));
CREATE TABLE IF NOT EXISTS public.ts_retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dropped_partitions text[] NOT NULL DEFAULT '{}',
  hourly_deleted bigint NOT NULL DEFAULT 0,
  daily_deleted bigint NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now());

CREATE OR REPLACE VIEW public.ts_bi_daily_feed AS
  SELECT series_code, subject_ref, bucket_day, points_count,
         value_sum, value_min, value_max, value_avg
  FROM public.ts_rollup_daily;

CREATE OR REPLACE FUNCTION public.ts_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('telemetry.timeseries');
BEGIN
  RETURN '{"enabled":false,"raw_retention_days":400,"hourly_retention_days":730,"daily_retention_days":3650,"roles":["OM_MANAGER","DATA_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.ts_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.ts_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

-- Monthly partition + BRIN index on time; idempotent, called on ingest
-- and once for the coming year so 50 million points never wait on DDL.
CREATE OR REPLACE FUNCTION public.ts_ensure_partition(p_month date) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: partition maintenance door, audited by callers.
DECLARE
  v_start date := date_trunc('month', p_month)::date;
  v_name text := 'ts_points_' || to_char(v_start, 'YYYYMM');
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.' || v_name) IS NULL THEN
    EXECUTE format(
      'CREATE TABLE public.%I PARTITION OF public.ts_points FOR VALUES FROM (%L) TO (%L)',
      v_name, v_start, (v_start + interval '1 month')::date);
    EXECUTE format('CREATE INDEX %I ON public.%I USING brin (observed_at)',
      v_name || '_time_brin', v_name);
    EXECUTE format('CREATE INDEX %I ON public.%I (series_code, subject_ref, observed_at)',
      v_name || '_series_idx', v_name);
  END IF;
  RETURN v_name;
END $$;

DO $$
DECLARE m date;
BEGIN
  FOR m IN SELECT generate_series(date_trunc('month', now())::date - interval '2 months',
                                  date_trunc('month', now())::date + interval '12 months',
                                  interval '1 month')::date LOOP
    PERFORM public.ts_ensure_partition(m);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.ts_series_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: series registry door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ts_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.ts_series
    (code, source_kind, subject_kind, unit, retention_days, rollup_enabled, state)
  VALUES (coalesce(p ->> 'code', 'TS-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'source_kind','telemetry'), coalesce(p ->> 'subject_kind','asset'),
    coalesce(p ->> 'unit',''), coalesce((p ->> 'retention_days')::int, 400),
    coalesce((p ->> 'rollup_enabled')::boolean, true), coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET source_kind = EXCLUDED.source_kind,
    subject_kind = EXCLUDED.subject_kind, unit = EXCLUDED.unit,
    retention_days = EXCLUDED.retention_days,
    rollup_enabled = EXCLUDED.rollup_enabled, state = EXCLUDED.state,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.ts_series x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.ts_rollup_rebuild(p_from timestamptz, p_to timestamptz, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: roll-up rebuild door, audited.
DECLARE v_hourly bigint; v_daily bigint;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ts_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.ts_rollup_hourly AS r
    (series_code, subject_ref, bucket_start, points_count, value_sum, value_min, value_max, value_avg)
  SELECT series_code, subject_ref, date_trunc('hour', observed_at),
         count(*), sum(value), min(value), max(value), avg(value)
  FROM public.ts_points
  WHERE observed_at >= p_from AND observed_at < p_to AND quality <> 'bad'
  GROUP BY series_code, subject_ref, date_trunc('hour', observed_at)
  ON CONFLICT (series_code, subject_ref, bucket_start) DO UPDATE SET
    points_count = EXCLUDED.points_count, value_sum = EXCLUDED.value_sum,
    value_min = EXCLUDED.value_min, value_max = EXCLUDED.value_max,
    value_avg = EXCLUDED.value_avg, updated_at = now();
  GET DIAGNOSTICS v_hourly = ROW_COUNT;
  INSERT INTO public.ts_rollup_daily AS r
    (series_code, subject_ref, bucket_day, points_count, value_sum, value_min, value_max, value_avg)
  SELECT series_code, subject_ref, observed_at::date,
         count(*), sum(value), min(value), max(value), avg(value)
  FROM public.ts_points
  WHERE observed_at >= p_from AND observed_at < p_to AND quality <> 'bad'
  GROUP BY series_code, subject_ref, observed_at::date
  ON CONFLICT (series_code, subject_ref, bucket_day) DO UPDATE SET
    points_count = EXCLUDED.points_count, value_sum = EXCLUDED.value_sum,
    value_min = EXCLUDED.value_min, value_max = EXCLUDED.value_max,
    value_avg = EXCLUDED.value_avg, updated_at = now();
  GET DIAGNOSTICS v_daily = ROW_COUNT;
  RETURN jsonb_build_object('hourly_buckets', v_hourly, 'daily_buckets', v_daily);
END $$;

CREATE OR REPLACE FUNCTION public.ts_ingest(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: bulk ingest door, audited; partitions ensured first.
DECLARE
  v_points jsonb := coalesce(p -> 'points', '[]'::jsonb);
  v_inserted bigint; v_from timestamptz; v_to timestamptz; m date;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ts_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(v_points) <> 'array' OR jsonb_array_length(v_points) = 0 THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT min((x ->> 'observed_at')::timestamptz), max((x ->> 'observed_at')::timestamptz)
    INTO v_from, v_to FROM jsonb_array_elements(v_points) x;
  FOR m IN SELECT generate_series(date_trunc('month', v_from)::date,
                                  date_trunc('month', v_to)::date,
                                  interval '1 month')::date LOOP
    PERFORM public.ts_ensure_partition(m);
  END LOOP;
  INSERT INTO public.ts_points (series_code, subject_ref, observed_at, value, quality, source_ref)
  SELECT x ->> 'series_code', coalesce(x ->> 'subject_ref',''),
         (x ->> 'observed_at')::timestamptz, (x ->> 'value')::numeric,
         coalesce(x ->> 'quality','good'), coalesce(x ->> 'source_ref','')
  FROM jsonb_array_elements(v_points) x
  ON CONFLICT (series_code, subject_ref, observed_at, source_ref) DO UPDATE
    SET value = EXCLUDED.value, quality = EXCLUDED.quality;
  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  PERFORM public.ts_rollup_rebuild(date_trunc('day', v_from),
                                   date_trunc('day', v_to) + interval '1 day', p_reason);
  RETURN jsonb_build_object('ingested', v_inserted, 'from', v_from, 'to', v_to);
END $$;

-- Retention by tier: a raw monthly partition drops only when its whole
-- month is older than the raw tier; hourly/daily rows expire by tier.
CREATE OR REPLACE FUNCTION public.ts_retention_apply(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: retention door, audited; drops recorded per run.
DECLARE
  v_cfg jsonb := public.ts_cfg();
  v_cutoff date := (now() - ((v_cfg ->> 'raw_retention_days')::int || ' days')::interval)::date;
  v_dropped text[] := '{}'; r record; v_hourly bigint; v_daily bigint; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ts_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN
    SELECT c.relname AS name,
           to_date(substring(c.relname from 11), 'YYYYMM') AS month_start
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    JOIN pg_class parent ON parent.oid = i.inhparent
    WHERE parent.relname = 'ts_points' AND c.relname ~ '^ts_points_[0-9]{6}$'
      AND (to_date(substring(c.relname from 11), 'YYYYMM') + interval '1 month')::date <= v_cutoff
  LOOP
    EXECUTE format('DROP TABLE public.%I', r.name);
    v_dropped := v_dropped || r.name;
  END LOOP;
  DELETE FROM public.ts_rollup_hourly
   WHERE bucket_start < now() - (((v_cfg ->> 'hourly_retention_days')::int) || ' days')::interval;
  GET DIAGNOSTICS v_hourly = ROW_COUNT;
  DELETE FROM public.ts_rollup_daily
   WHERE bucket_day < (now() - (((v_cfg ->> 'daily_retention_days')::int) || ' days')::interval)::date;
  GET DIAGNOSTICS v_daily = ROW_COUNT;
  INSERT INTO public.ts_retention_runs
    (dropped_partitions, hourly_deleted, daily_deleted, reason)
  VALUES (v_dropped, v_hourly, v_daily, p_reason) RETURNING id INTO v_id;
  RETURN jsonb_build_object('run_id', v_id, 'dropped_partitions', v_dropped,
    'hourly_deleted', v_hourly, 'daily_deleted', v_daily, 'raw_cutoff', v_cutoff);
END $$;

CREATE OR REPLACE FUNCTION public.ts_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door; one-year chart reads the daily roll-up only.
BEGIN
  PERFORM public.ts_gate(false);
  RETURN jsonb_build_object(
    'cfg', public.ts_cfg(),
    'series', coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code)
      FROM public.ts_series s), '[]'::jsonb),
    'partitions', coalesce((SELECT jsonb_agg(c.relname ORDER BY c.relname)
      FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      JOIN pg_class parent ON parent.oid = i.inhparent
      WHERE parent.relname = 'ts_points'), '[]'::jsonb),
    'daily_chart', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.bucket_day)
      FROM public.ts_bi_daily_feed d
      WHERE d.bucket_day >= (now() - interval '365 days')::date), '[]'::jsonb),
    'retention_runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.ts_retention_runs ORDER BY created_at DESC LIMIT 20) x),
      '[]'::jsonb),
    'kpi', jsonb_build_object(
      'series', (SELECT count(*) FROM public.ts_series),
      'hourly_buckets', (SELECT count(*) FROM public.ts_rollup_hourly),
      'daily_buckets', (SELECT count(*) FROM public.ts_rollup_daily)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ts_series','ts_points','ts_rollup_hourly','ts_rollup_daily','ts_retention_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
         AND tablename = t AND policyname = t || '_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('telemetry.timeseries','operations','object',
   '{"enabled":false,"raw_retention_days":400,"hourly_retention_days":730,"daily_retention_days":3650,"roles":["OM_MANAGER","DATA_MANAGER"]}'::jsonb,
   NULL,'/settings/operations/timeseries',
   'Time series retention tiers for raw partitions, hourly and daily roll-ups.',
   '202612312321 FEAT-27',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"operations/timeseries","label_en":"Time series store","label_ar":"مخزن السلاسل الزمنية","order":54}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/data-hub","en":"Data hub","ar":"مركز البيانات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ts_cfg()','ts_gate(boolean)','ts_ensure_partition(date)','ts_series_save(jsonb,text)','ts_rollup_rebuild(timestamptz,timestamptz,text)','ts_ingest(jsonb,text)','ts_retention_apply(text)','ts_dashboard_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
