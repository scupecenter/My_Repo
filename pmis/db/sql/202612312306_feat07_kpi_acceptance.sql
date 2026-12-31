-- 202612312306_feat07_kpi_acceptance (FEAT-07): measured KPI acceptance
-- (SSV, cluster) and post-launch performance. KPI definitions, targets by
-- scope/stage, monthly-partitioned measurements, acceptance runs with
-- per-sector pass/fail: one failing sector fails the run, opens one snag
-- to the vendor, blocks PAC and holds the payment milestone; a corrected
-- re-test passes, closes the snags and keeps the first run. Import (OSS
-- connector or Excel paste) runs the evaluation; all-pass proposes the
-- D11/F2 task for approval; load above the limit for N weeks creates one
-- capacity demand. Settings network.kpi_acceptance OFF by default.
-- Depends FEAT-05 (cells); starts at site level, cell_id optional.
-- Mirror: apps/api/prisma/migrations/202612312306_feat07_kpi_acceptance/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.net_kpi_definitions (
  code text PRIMARY KEY, unit text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('higher','lower')),
  technology text, aggregation text NOT NULL DEFAULT 'avg'
    CHECK (aggregation IN ('avg','min','max','sum','p95')),
  name_en text NOT NULL, name_ar text NOT NULL);
CREATE TABLE IF NOT EXISTS public.net_kpi_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kpi_code text NOT NULL REFERENCES public.net_kpi_definitions(code),
  scope_kind text NOT NULL CHECK (scope_kind IN ('global','site','cluster','contract')),
  scope_ref uuid, contract_id uuid,
  stage text NOT NULL CHECK (stage IN ('ssv','cluster','post_launch')),
  min_value numeric, max_value numeric,
  valid_from date NOT NULL DEFAULT current_date, valid_to date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (min_value IS NOT NULL OR max_value IS NOT NULL),
  CHECK (valid_to IS NULL OR valid_to >= valid_from));
CREATE TABLE IF NOT EXISTS public.net_kpi_measurements (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  kpi_code text NOT NULL, cell_id uuid, site_id uuid, cluster_id uuid,
  sector_no int CHECK (sector_no IS NULL OR sector_no >= 1),
  period_start timestamptz NOT NULL,
  period_kind text NOT NULL DEFAULT 'day' CHECK (period_kind IN ('day','week','month')),
  value numeric NOT NULL, sample_count int NOT NULL DEFAULT 1 CHECK (sample_count >= 0),
  source text NOT NULL DEFAULT 'excel' CHECK (source IN ('oss','excel','manual')),
  batch_id uuid, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, period_start)) PARTITION BY RANGE (period_start);
CREATE TABLE IF NOT EXISTS public.net_kpi_measurements_default
  PARTITION OF public.net_kpi_measurements DEFAULT;
CREATE INDEX IF NOT EXISTS net_kpi_measurements_scope
  ON public.net_kpi_measurements (kpi_code, site_id, cluster_id, sector_no, period_start);
CREATE TABLE IF NOT EXISTS public.kpi_acceptance_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('site','cluster')),
  scope_ref uuid NOT NULL, vendor_party_id uuid,
  stage text NOT NULL CHECK (stage IN ('ssv','cluster','post_launch')),
  result text NOT NULL CHECK (result IN ('pass','fail')),
  exceptions jsonb NOT NULL DEFAULT '[]'::jsonb,
  pac_blocked boolean NOT NULL DEFAULT false,
  payment_hold boolean NOT NULL DEFAULT false,
  proposed_task text CHECK (proposed_task IN ('D11','F2')),
  supersedes_run_id uuid REFERENCES public.kpi_acceptance_runs(id),
  approved_by text, approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.kpi_acceptance_snags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.kpi_acceptance_runs(id) ON DELETE CASCADE,
  vendor_party_id uuid, kpi_code text NOT NULL, sector_no int,
  measured numeric, target_min numeric, target_max numeric,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
  UNIQUE (run_id, kpi_code, sector_no));
CREATE TABLE IF NOT EXISTS public.kpi_capacity_demands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid, cluster_id uuid, kpi_code text NOT NULL,
  weeks_above int NOT NULL, limit_value numeric NOT NULL, peak_value numeric,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','closed')),
  demand_ref text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS kpi_capacity_demands_one_open
  ON public.kpi_capacity_demands (coalesce(site_id, cluster_id), kpi_code)
  WHERE status = 'open';

INSERT INTO public.net_kpi_definitions (code, unit, direction, technology, aggregation, name_en, name_ar) VALUES
  ('coverage_rsrp','dBm','higher',NULL,'avg','Coverage RSRP','تغطية RSRP'),
  ('throughput_dl','Mbps','higher',NULL,'avg','Downlink throughput','سرعة التنزيل'),
  ('drop_rate','%','lower',NULL,'avg','Call/session drop rate','نسبة انقطاع المكالمات'),
  ('cell_load','%','lower',NULL,'p95','Cell load','حمل الخلية'),
  ('availability','%','higher',NULL,'avg','Availability','التوفر')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.net_kpi_ensure_partition(p_month date)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal partition door for KPI import.
DECLARE v_name text := 'net_kpi_measurements_' || to_char(p_month, 'YYYYMM');
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.' || v_name) IS NULL THEN
    EXECUTE format('CREATE TABLE public.%I PARTITION OF public.net_kpi_measurements
      FOR VALUES FROM (%L) TO (%L)', v_name,
      date_trunc('month', p_month)::timestamptz,
      (date_trunc('month', p_month) + interval '1 month')::timestamptz);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.kpi_definition_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF engineer door, audited.
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_kpi_definitions (code, unit, direction, technology, aggregation, name_en, name_ar)
  VALUES (p ->> 'code', p ->> 'unit', p ->> 'direction', p ->> 'technology',
    coalesce(p ->> 'aggregation','avg'), p ->> 'name_en', p ->> 'name_ar')
  ON CONFLICT (code) DO UPDATE SET unit = EXCLUDED.unit, direction = EXCLUDED.direction,
    technology = EXCLUDED.technology, aggregation = EXCLUDED.aggregation,
    name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar;
  RETURN (SELECT to_jsonb(d) FROM public.net_kpi_definitions d WHERE d.code = p ->> 'code');
END $$;

CREATE OR REPLACE FUNCTION public.kpi_target_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF engineer / quality door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.net_kpi_targets (id, kpi_code, scope_kind, scope_ref, contract_id,
      stage, min_value, max_value, valid_from, valid_to)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()), p ->> 'kpi_code',
    p ->> 'scope_kind', nullif(p ->> 'scope_ref','')::uuid,
    nullif(p ->> 'contract_id','')::uuid, p ->> 'stage',
    nullif(p ->> 'min_value','')::numeric, nullif(p ->> 'max_value','')::numeric,
    coalesce(nullif(p ->> 'valid_from','')::date, current_date),
    nullif(p ->> 'valid_to','')::date)
  ON CONFLICT (id) DO UPDATE SET kpi_code = EXCLUDED.kpi_code,
    scope_kind = EXCLUDED.scope_kind, scope_ref = EXCLUDED.scope_ref,
    contract_id = EXCLUDED.contract_id, stage = EXCLUDED.stage,
    min_value = EXCLUDED.min_value, max_value = EXCLUDED.max_value,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(t) FROM public.net_kpi_targets t WHERE t.id = v_id);
END $$;

-- Evaluation: every applicable target is checked per sector over the
-- window; a missing/short sample or an out-of-target aggregate is an
-- exception. Any exception fails the run, opens one snag per failing
-- sector/KPI to the vendor, blocks PAC and holds the payment milestone.
-- A pass proposes D11 (SSV) or F2 (cluster) for approval and closes the
-- open snags of earlier runs of the same scope; runs are never rewritten.
CREATE OR REPLACE FUNCTION public.kpi_evaluate(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF_ENG prepares; result is computed, never typed.
DECLARE
  v_scope text := p ->> 'scope_kind'; v_ref uuid := (p ->> 'scope_ref')::uuid;
  v_stage text := p ->> 'stage';
  v_days int := coalesce(nullif(p ->> 'window_days','')::int, 30);
  v_min_sample int := coalesce(nullif(p ->> 'minimum_sample','')::int, 1);
  v_exceptions jsonb := '[]'::jsonb; v_run uuid; v_prev uuid; r record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT id INTO v_prev FROM public.kpi_acceptance_runs
   WHERE scope_kind = v_scope AND scope_ref = v_ref AND stage = v_stage
   ORDER BY created_at DESC LIMIT 1;
  FOR r IN
    SELECT t.kpi_code, t.min_value, t.max_value, m.sector_no,
           CASE d.aggregation WHEN 'min' THEN min(m.value) WHEN 'max' THEN max(m.value)
                WHEN 'sum' THEN sum(m.value)
                WHEN 'p95' THEN percentile_cont(0.95) WITHIN GROUP (ORDER BY m.value)
                ELSE avg(m.value) END AS measured,
           coalesce(sum(m.sample_count), 0) AS samples
      FROM public.net_kpi_targets t
      JOIN public.net_kpi_definitions d ON d.code = t.kpi_code
      LEFT JOIN public.net_kpi_measurements m
        ON m.kpi_code = t.kpi_code
       AND ((v_scope = 'site' AND m.site_id = v_ref)
         OR (v_scope = 'cluster' AND m.cluster_id = v_ref))
       AND m.period_start >= now() - make_interval(days => v_days)
     WHERE t.stage = v_stage
       AND (t.scope_kind = 'global'
         OR (t.scope_kind = v_scope AND t.scope_ref = v_ref)
         OR (t.scope_kind = 'contract' AND t.contract_id = nullif(p ->> 'contract_id','')::uuid))
       AND t.valid_from <= current_date AND (t.valid_to IS NULL OR t.valid_to >= current_date)
     GROUP BY t.kpi_code, t.min_value, t.max_value, m.sector_no, d.aggregation
  LOOP
    IF r.measured IS NULL OR r.samples < v_min_sample
       OR (r.min_value IS NOT NULL AND r.measured < r.min_value)
       OR (r.max_value IS NOT NULL AND r.measured > r.max_value) THEN
      v_exceptions := v_exceptions || jsonb_build_array(jsonb_build_object(
        'kpi_code', r.kpi_code, 'sector_no', r.sector_no, 'measured', r.measured,
        'samples', r.samples, 'target_min', r.min_value, 'target_max', r.max_value,
        'reason', CASE WHEN r.measured IS NULL THEN 'no_measurement'
                       WHEN r.samples < v_min_sample THEN 'below_minimum_sample'
                       ELSE 'out_of_target' END));
    END IF;
  END LOOP;
  INSERT INTO public.kpi_acceptance_runs (scope_kind, scope_ref, vendor_party_id, stage,
      result, exceptions, pac_blocked, payment_hold, proposed_task, supersedes_run_id)
  VALUES (v_scope, v_ref, nullif(p ->> 'vendor_party_id','')::uuid, v_stage,
    CASE WHEN jsonb_array_length(v_exceptions) = 0 THEN 'pass' ELSE 'fail' END,
    v_exceptions,
    jsonb_array_length(v_exceptions) > 0, jsonb_array_length(v_exceptions) > 0,
    CASE WHEN jsonb_array_length(v_exceptions) = 0
         THEN CASE WHEN v_stage = 'ssv' THEN 'D11' WHEN v_stage = 'cluster' THEN 'F2' END END,
    v_prev)
  RETURNING id INTO v_run;
  IF jsonb_array_length(v_exceptions) > 0 THEN
    INSERT INTO public.kpi_acceptance_snags (run_id, vendor_party_id, kpi_code, sector_no,
        measured, target_min, target_max)
    SELECT v_run, nullif(p ->> 'vendor_party_id','')::uuid, e ->> 'kpi_code',
      nullif(e ->> 'sector_no','')::int, nullif(e ->> 'measured','')::numeric,
      nullif(e ->> 'target_min','')::numeric, nullif(e ->> 'target_max','')::numeric
      FROM jsonb_array_elements(v_exceptions) e
    ON CONFLICT (run_id, kpi_code, sector_no) DO NOTHING;
  ELSE
    UPDATE public.kpi_acceptance_snags s SET status = 'closed', closed_at = now()
      FROM public.kpi_acceptance_runs old
     WHERE s.run_id = old.id AND s.status = 'open'
       AND old.scope_kind = v_scope AND old.scope_ref = v_ref AND old.stage = v_stage;
  END IF;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('open_snags',
      (SELECT count(*) FROM public.kpi_acceptance_snags WHERE run_id = v_run AND status = 'open'))
    FROM public.kpi_acceptance_runs x WHERE x.id = v_run);
END $$;

-- Import from the OSS connector or an Excel paste: rows are stored under
-- one batch, monthly partitions are ensured, then evaluation runs.
CREATE OR REPLACE FUNCTION public.kpi_import(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF engineer / OSS connector door, audited.
DECLARE r jsonb; v_batch uuid := gen_random_uuid(); v_count int := 0; v_run jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'rows','[]'::jsonb)) LOOP
    PERFORM public.net_kpi_ensure_partition(
      coalesce(nullif(r ->> 'period_start','')::timestamptz, now())::date);
    INSERT INTO public.net_kpi_measurements (kpi_code, cell_id, site_id, cluster_id,
        sector_no, period_start, period_kind, value, sample_count, source, batch_id)
    VALUES (r ->> 'kpi_code', nullif(r ->> 'cell_id','')::uuid,
      coalesce(nullif(r ->> 'site_id','')::uuid,
        CASE WHEN p ->> 'scope_kind' = 'site' THEN (p ->> 'scope_ref')::uuid END),
      coalesce(nullif(r ->> 'cluster_id','')::uuid,
        CASE WHEN p ->> 'scope_kind' = 'cluster' THEN (p ->> 'scope_ref')::uuid END),
      nullif(r ->> 'sector_no','')::int,
      coalesce(nullif(r ->> 'period_start','')::timestamptz, now()),
      coalesce(r ->> 'period_kind','day'), (r ->> 'value')::numeric,
      coalesce(nullif(r ->> 'sample_count','')::int, 1),
      coalesce(r ->> 'source','excel'), v_batch);
    v_count := v_count + 1;
  END LOOP;
  IF p ? 'scope_ref' AND p ? 'stage' THEN
    v_run := public.kpi_evaluate(p - 'rows', p_reason);
  END IF;
  RETURN jsonb_build_object('batch_id', v_batch, 'imported', v_count, 'run', v_run);
END $$;

CREATE OR REPLACE FUNCTION public.kpi_run_approve(p_run uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: QUALITY_MANAGER approval door; only a passing run.
DECLARE v_result text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT result INTO v_result FROM public.kpi_acceptance_runs WHERE id = p_run;
  IF v_result IS NULL THEN
    RAISE EXCEPTION 'kpi acceptance run not found' USING ERRCODE = 'validation_failed';
  END IF;
  IF v_result <> 'pass' THEN
    RAISE EXCEPTION 'a failing KPI run cannot be approved; PAC stays blocked'
      USING ERRCODE = 'validation_failed';
  END IF;
  UPDATE public.kpi_acceptance_runs
     SET approved_by = coalesce(nullif(current_setting('app.user_id', true),''),
           'quality_manager'), approved_at = now()
   WHERE id = p_run;
  RETURN (SELECT to_jsonb(x) FROM public.kpi_acceptance_runs x WHERE x.id = p_run);
END $$;

CREATE OR REPLACE FUNCTION public.kpi_trend(p_kpi text, p_site uuid, p_cluster uuid,
  p_from timestamptz, p_to timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network quality read door.
DECLARE v_dir text; v_first numeric; v_last numeric; v_series jsonb;
BEGIN
  SELECT direction INTO v_dir FROM public.net_kpi_definitions WHERE code = p_kpi;
  SELECT coalesce(jsonb_agg(jsonb_build_object('period_start', period_start,
           'sector_no', sector_no, 'value', value) ORDER BY period_start), '[]'::jsonb)
    INTO v_series FROM public.net_kpi_measurements
   WHERE kpi_code = p_kpi AND (p_site IS NULL OR site_id = p_site)
     AND (p_cluster IS NULL OR cluster_id = p_cluster)
     AND (p_from IS NULL OR period_start >= p_from)
     AND (p_to IS NULL OR period_start <= p_to);
  SELECT value INTO v_first FROM public.net_kpi_measurements
   WHERE kpi_code = p_kpi AND (p_site IS NULL OR site_id = p_site)
   ORDER BY period_start LIMIT 1;
  SELECT value INTO v_last FROM public.net_kpi_measurements
   WHERE kpi_code = p_kpi AND (p_site IS NULL OR site_id = p_site)
   ORDER BY period_start DESC LIMIT 1;
  RETURN jsonb_build_object('kpi_code', p_kpi, 'direction', v_dir, 'series', v_series,
    'first_value', v_first, 'last_value', v_last,
    'got_worse', CASE WHEN v_first IS NULL OR v_last IS NULL THEN false
                      WHEN v_dir = 'higher' THEN v_last < v_first
                      ELSE v_last > v_first END);
END $$;

-- Capacity watch: weekly load above the limit for N consecutive weeks
-- creates one open demand (existing demand intake reads this table).
CREATE OR REPLACE FUNCTION public.kpi_capacity_watch(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: capacity planning door, audited.
DECLARE
  v_kpi text := coalesce(p ->> 'kpi_code','cell_load');
  v_limit numeric := coalesce(nullif(p ->> 'limit','')::numeric, 80);
  v_weeks int := coalesce(nullif(p ->> 'weeks','')::int, 4);
  v_created int := 0; r record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN
    WITH weekly AS (
      SELECT site_id, cluster_id, date_trunc('week', period_start) AS wk, avg(value) AS v
        FROM public.net_kpi_measurements WHERE kpi_code = v_kpi
         AND period_start >= now() - make_interval(weeks => v_weeks + 1)
       GROUP BY site_id, cluster_id, date_trunc('week', period_start))
    SELECT site_id, cluster_id, count(*) AS weeks_above, max(v) AS peak
      FROM weekly WHERE v > v_limit AND wk >= date_trunc('week', now()) - make_interval(weeks => v_weeks)
     GROUP BY site_id, cluster_id HAVING count(*) >= v_weeks
  LOOP
    INSERT INTO public.kpi_capacity_demands (site_id, cluster_id, kpi_code, weeks_above,
        limit_value, peak_value, demand_ref)
    VALUES (r.site_id, r.cluster_id, v_kpi, r.weeks_above, v_limit, r.peak,
      'KPI-CAPACITY-' || to_char(now(),'YYYYMMDD'))
    ON CONFLICT (coalesce(site_id, cluster_id), kpi_code) WHERE status = 'open' DO NOTHING;
    IF FOUND THEN v_created := v_created + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('created_demands', v_created,
    'watch_list', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM public.kpi_capacity_demands d
      WHERE d.status = 'open'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.kpi_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network quality read door.
BEGIN
  RETURN jsonb_build_object(
    'definitions', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.code)
      FROM public.net_kpi_definitions d), '[]'::jsonb),
    'targets', coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM public.net_kpi_targets t), '[]'::jsonb),
    'runs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.kpi_acceptance_runs ORDER BY created_at DESC LIMIT 100) x), '[]'::jsonb),
    'open_snags', coalesce((SELECT jsonb_agg(to_jsonb(s)) FROM public.kpi_acceptance_snags s
      WHERE s.status = 'open'), '[]'::jsonb),
    'capacity_watch', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM public.kpi_capacity_demands d
      WHERE d.status = 'open'), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'first_time_ssv_pass_rate', (SELECT CASE WHEN count(*) = 0 THEN NULL
          ELSE round(100.0 * count(*) FILTER (WHERE result = 'pass') / count(*), 1) END
        FROM public.kpi_acceptance_runs WHERE stage = 'ssv' AND supersedes_run_id IS NULL),
      'sites_below_target', (SELECT count(DISTINCT scope_ref) FROM public.kpi_acceptance_runs
        WHERE result = 'fail' AND pac_blocked),
      'open_snags', (SELECT count(*) FROM public.kpi_acceptance_snags WHERE status = 'open')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['net_kpi_definitions','net_kpi_targets','kpi_acceptance_runs','kpi_acceptance_snags','kpi_capacity_demands'] LOOP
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

ALTER TABLE public.net_kpi_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.net_kpi_measurements FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.net_kpi_measurements FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'net_kpi_measurements' AND policyname = 'net_kpi_measurements_definer') THEN
    CREATE POLICY net_kpi_measurements_definer ON public.net_kpi_measurements
      TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('network.kpi_acceptance','network','object',
   '{"enabled":false,"minimum_sample":10,"evaluation_window_days":30,"capacity":{"kpi_code":"cell_load","limit":80,"weeks":4},"roles":{"prepare":"RF_ENG","approve":"QUALITY_MANAGER"},"target_sets":[]}'::jsonb,
   NULL,'/settings/network/kpi-acceptance',
   'Measured KPI acceptance: SSV and cluster targets, evaluation window, capacity limits.',
   '202612312306 FEAT-07',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"network/kpi-acceptance","label_en":"KPI acceptance","label_ar":"قبول مؤشرات الأداء","order":41}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['net_kpi_ensure_partition(date)','kpi_definition_save(jsonb,text)','kpi_target_save(jsonb,text)','kpi_evaluate(jsonb,text)','kpi_import(jsonb,text)','kpi_run_approve(uuid,text)','kpi_trend(text,uuid,uuid,timestamptz,timestamptz)','kpi_capacity_watch(jsonb,text)','kpi_dashboard_json()'] LOOP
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
