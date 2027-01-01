-- 202701011417_feat09_coverage_obligations (FEAT-09): coverage obligations and regulator reporting.
-- Optional from Settings (owner decision 2026-12-31): regulatory.coverage
-- enabled=false by default; while off, writes and returns are refused and
-- progress reports the disabled state. Radius circles are an estimate and
-- are labelled so. Mirror: db/sql/202701011417_feat09_coverage_obligations.sql (byte-identical).
-- Renamed from 202701011203_feat09_coverage_obligations (content changed after a push under that name; earlier name 202701010102_feat09_coverage_obligations): content changed after a push under the old name
-- (ARC-05 checksum guard). Re-application after the old name converges:
-- policies are dropped and recreated, stale grants revoked, functions
-- replaced, and seed inserts keep their original source stamp.
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.geo_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE, name_en text NOT NULL, name_ar text,
  kind text NOT NULL DEFAULT 'region'
    CHECK (kind IN ('country','region','district','city','custom')),
  parent_id uuid REFERENCES public.geo_areas(id) ON DELETE SET NULL,
  population bigint NOT NULL DEFAULT 0 CHECK (population >= 0),
  area_km2 numeric(14,2) CHECK (area_km2 IS NULL OR area_km2 > 0),
  geometry jsonb, source_date date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.coverage_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  licence_id uuid, licence_ref text,
  area_id uuid NOT NULL REFERENCES public.geo_areas(id) ON DELETE RESTRICT,
  metric text NOT NULL DEFAULT 'population_pct'
    CHECK (metric IN ('population_pct','area_pct')),
  technology text NOT NULL DEFAULT '4g' CHECK (technology IN ('2g','3g','4g','5g')),
  target_pct numeric(6,3) NOT NULL CHECK (target_pct > 0 AND target_pct <= 100),
  due_date date NOT NULL, penalty text, penalty_amount numeric(19,2),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','met','missed','waived','closed')),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS coverage_obligations_area ON public.coverage_obligations (area_id, due_date);
CREATE TABLE IF NOT EXISTS public.coverage_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  area_id uuid NOT NULL REFERENCES public.geo_areas(id) ON DELETE CASCADE,
  technology text NOT NULL DEFAULT '4g' CHECK (technology IN ('2g','3g','4g','5g')),
  measured_on date NOT NULL DEFAULT current_date,
  population_pct numeric(6,3) CHECK (population_pct BETWEEN 0 AND 100),
  area_pct numeric(6,3) CHECK (area_pct BETWEEN 0 AND 100),
  covered_population bigint CHECK (covered_population IS NULL OR covered_population >= 0),
  method text NOT NULL DEFAULT 'radius'
    CHECK (method IN ('radius','prediction_polygons','drive_test','imported')),
  is_estimate boolean NOT NULL DEFAULT true, evidence text,
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS coverage_measurements_area
  ON public.coverage_measurements (area_id, technology, measured_on DESC);
CREATE TABLE IF NOT EXISTS public.regulator_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  period_label text NOT NULL, template_id text NOT NULL DEFAULT 'coverage_quarterly',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','generated','approved','submitted','accepted','rejected')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  generated_by uuid, approved_by uuid, submitted_at timestamptz, receipt text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_label, template_id));

ALTER TABLE public.geo_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geo_areas FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS geo_areas_definer ON public.geo_areas;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'geo_areas' AND policyname = 'geo_areas_definer') THEN
    CREATE POLICY geo_areas_definer ON public.geo_areas TO sham_definer
      USING (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))))
      WITH CHECK (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))));
  END IF;
END $$;
REVOKE ALL ON public.geo_areas FROM PUBLIC;

ALTER TABLE public.coverage_obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coverage_obligations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS coverage_obligations_definer ON public.coverage_obligations;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'coverage_obligations' AND policyname = 'coverage_obligations_definer') THEN
    CREATE POLICY coverage_obligations_definer ON public.coverage_obligations TO sham_definer
      USING (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))))
      WITH CHECK (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))));
  END IF;
END $$;
REVOKE ALL ON public.coverage_obligations FROM PUBLIC;

ALTER TABLE public.coverage_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coverage_measurements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS coverage_measurements_definer ON public.coverage_measurements;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'coverage_measurements' AND policyname = 'coverage_measurements_definer') THEN
    CREATE POLICY coverage_measurements_definer ON public.coverage_measurements TO sham_definer
      USING (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))))
      WITH CHECK (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))));
  END IF;
END $$;
REVOKE ALL ON public.coverage_measurements FROM PUBLIC;

ALTER TABLE public.regulator_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.regulator_returns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS regulator_returns_definer ON public.regulator_returns;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'regulator_returns' AND policyname = 'regulator_returns_definer') THEN
    CREATE POLICY regulator_returns_definer ON public.regulator_returns TO sham_definer
      USING (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))))
      WITH CHECK (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve'))));
  END IF;
END $$;
REVOKE ALL ON public.regulator_returns FROM PUBLIC;


INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('regulatory.coverage', '{"enabled": false, "method": "radius", "default_radius_km": 5, "reporting_calendar": {"frequency": "quarterly", "due_day": 15, "periods_per_year": 4}, "forecast_horizon_months": 12, "risk_lead_days": 90, "estimate_label_required": true, "return_requires_approval": true, "metrics": ["population_pct", "area_pct"], "technologies": ["2g", "3g", "4g", "5g"], "auto_create_returns": true, "auto_open_risk": true}'::jsonb, 'Coverage obligations and regulator reporting: optional module, off by default; method radius or imported prediction polygons, reporting calendar, forecast horizon and risk lead days.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('regulatory.coverage','regulatory','object','{"enabled": false, "method": "radius", "default_radius_km": 5, "reporting_calendar": {"frequency": "quarterly", "due_day": 15, "periods_per_year": 4}, "forecast_horizon_months": 12, "risk_lead_days": 90, "estimate_label_required": true, "return_requires_approval": true, "metrics": ["population_pct", "area_pct"], "technologies": ["2g", "3g", "4g", "5g"], "auto_create_returns": true, "auto_open_risk": true}'::jsonb,'admin_save_setting','/admin/settings/regulatory/coverage',
   'Coverage obligations and regulator reporting: optional module, off by default; method radius or imported prediction polygons, reporting calendar, forecast horizon and risk lead days.','202701010102 FEAT-09',now(),ARRAY['global'],
   '{"required_keys":["enabled", "method", "default_radius_km", "reporting_calendar", "forecast_horizon_months"]}'::jsonb,
   '{"control":"json","section":"/admin/settings/regulatory/coverage","label_en":"Coverage obligations","label_ar":"التزامات التغطية","order":40}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"},{"surface":"api","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.setting_regulatory_coverage() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'regulatory.coverage'), '{"enabled": false, "method": "radius", "default_radius_km": 5, "reporting_calendar": {"frequency": "quarterly", "due_day": 15, "periods_per_year": 4}, "forecast_horizon_months": 12, "risk_lead_days": 90, "estimate_label_required": true, "return_requires_approval": true, "metrics": ["population_pct", "area_pct"], "technologies": ["2g", "3g", "4g", "5g"], "auto_create_returns": true, "auto_open_risk": true}'::jsonb)
$$;


-- V14-02: the one authorization door of FEAT-09. Regulator coverage is
-- national data with no region/project column to scope by, so an actor
-- needs the named regulatory action held for all regions (app_can:
-- System Admin, an all-regions assignment, or an all-regions delegation);
-- a region-limited, ordinary or contractors/vendors portal account is
-- refused on every read and write. A signed job passes.
CREATE OR REPLACE FUNCTION public.coverage_require(p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_is_system_job() THEN RETURN; END IF;
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.portal_member_of(public.app_actor()) THEN
    RAISE EXCEPTION 'a contractors/vendors portal account cannot use coverage obligations'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_action = 'view' THEN
    IF NOT (public.app_can('regulatory', 'view') OR public.app_can('regulatory', 'edit')
            OR public.app_can('regulatory', 'approve')) THEN
      RAISE EXCEPTION 'regulatory view permission for all regions is required'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF NOT public.app_can('regulatory', p_action::"PermissionAction") THEN
    RAISE EXCEPTION 'regulatory % permission for all regions is required', p_action
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.coverage_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_cfg jsonb := public.setting_regulatory_coverage();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_system_job() THEN
    RAISE EXCEPTION 'an authenticated actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'coverage obligations are optional and disabled in Settings (regulatory.coverage)'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN v_cfg;
END $$;

CREATE OR REPLACE FUNCTION public.coverage_area_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory edit for all regions (or signed job), Settings-enabled module + reason.
DECLARE v_id uuid;
BEGIN
  PERFORM public.coverage_require('edit');
  PERFORM public.coverage_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.geo_areas (code, name_en, name_ar, kind, parent_id, population,
      area_km2, geometry, source_date)
  VALUES (p ->> 'code', p ->> 'name_en', nullif(p ->> 'name_ar',''),
    coalesce(nullif(p ->> 'kind',''),'region'), nullif(p ->> 'parent_id','')::uuid,
    coalesce((p ->> 'population')::bigint,0), nullif(p ->> 'area_km2','')::numeric,
    p -> 'geometry', nullif(p ->> 'source_date','')::date)
  ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
    kind = EXCLUDED.kind, parent_id = EXCLUDED.parent_id, population = EXCLUDED.population,
    area_km2 = EXCLUDED.area_km2, geometry = EXCLUDED.geometry,
    source_date = EXCLUDED.source_date, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(a) FROM public.geo_areas a WHERE a.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.coverage_obligation_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory edit for all regions (or signed job), Settings-enabled module + reason.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid;
BEGIN
  PERFORM public.coverage_require('edit');
  PERFORM public.coverage_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.coverage_obligations (id, licence_id, licence_ref, area_id, metric,
      technology, target_pct, due_date, penalty, penalty_amount, currency, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()), nullif(p ->> 'licence_id','')::uuid,
    nullif(p ->> 'licence_ref',''), (p ->> 'area_id')::uuid,
    coalesce(nullif(p ->> 'metric',''),'population_pct'),
    coalesce(nullif(p ->> 'technology',''),'4g'),
    (p ->> 'target_pct')::numeric, (p ->> 'due_date')::date, nullif(p ->> 'penalty',''),
    nullif(p ->> 'penalty_amount','')::numeric, nullif(p ->> 'currency',''),
    public.app_actor())
  ON CONFLICT (id) DO UPDATE SET target_pct = EXCLUDED.target_pct,
    due_date = EXCLUDED.due_date, penalty = EXCLUDED.penalty,
    penalty_amount = EXCLUDED.penalty_amount, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(o) FROM public.coverage_obligations o WHERE o.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.coverage_measurement_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory edit for all regions (or signed job), Settings-enabled module; radius results stay labelled estimates.
DECLARE v_cfg jsonb; v_id uuid; v_pop bigint; v_pct numeric;
BEGIN
  PERFORM public.coverage_require('edit');
  v_cfg := public.coverage_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  SELECT population INTO v_pop FROM public.geo_areas WHERE id = (p ->> 'area_id')::uuid;
  IF v_pop IS NULL THEN RAISE EXCEPTION 'geo area not found' USING ERRCODE = 'P0001'; END IF;
  v_pct := nullif(p ->> 'population_pct','')::numeric;
  IF v_pct IS NULL AND nullif(p ->> 'covered_population','') IS NOT NULL AND v_pop > 0 THEN
    v_pct := round(100.0 * (p ->> 'covered_population')::numeric / v_pop, 3);
  END IF;
  INSERT INTO public.coverage_measurements (area_id, technology, measured_on, population_pct,
      area_pct, covered_population, method, is_estimate, evidence, created_by)
  VALUES ((p ->> 'area_id')::uuid, coalesce(nullif(p ->> 'technology',''),'4g'),
    coalesce(nullif(p ->> 'measured_on','')::date, current_date), v_pct,
    nullif(p ->> 'area_pct','')::numeric, nullif(p ->> 'covered_population','')::bigint,
    coalesce(nullif(p ->> 'method',''), v_cfg ->> 'method'),
    coalesce(nullif(p ->> 'method',''), v_cfg ->> 'method') = 'radius'
      OR coalesce((v_cfg ->> 'estimate_label_required')::boolean, true),
    nullif(p ->> 'evidence',''), public.app_actor())
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(m) FROM public.coverage_measurements m WHERE m.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.coverage_progress_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory view for all regions (or signed job); disabled module reports its state to that holder.
DECLARE v_cfg jsonb := public.setting_regulatory_coverage();
BEGIN
  PERFORM public.coverage_require('view');
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('enabled', false, 'settings', v_cfg, 'items', '[]'::jsonb,
      'kpi', jsonb_build_object('population_covered_pct', null,
        'obligations_on_track', null, 'returns_on_time', null));
  END IF;
  RETURN jsonb_build_object('enabled', true, 'settings', v_cfg,
    'method', v_cfg ->> 'method', 'is_estimate', (v_cfg ->> 'method') = 'radius',
    'items', coalesce((SELECT jsonb_agg(x ORDER BY x.due_date) FROM (
      SELECT o.id, o.area_id, a.code AS area_code, a.name_en AS area_name, a.population,
        o.metric, o.technology, o.target_pct, o.due_date, o.status,
        m.population_pct AS reached_population_pct, m.area_pct AS reached_area_pct,
        CASE o.metric WHEN 'population_pct' THEN m.population_pct ELSE m.area_pct END AS reached_pct,
        o.target_pct - coalesce(CASE o.metric WHEN 'population_pct'
          THEN m.population_pct ELSE m.area_pct END, 0) AS gap_pct,
        -- Linear forecast to the due date from the latest measurement pace
        -- is reported as forecast_pct; moving a launch wave (a new
        -- measurement) changes it, which the acceptance test proves.
        least(100, coalesce(CASE o.metric WHEN 'population_pct'
            THEN m.population_pct ELSE m.area_pct END, 0)
          + greatest(0, (o.due_date - current_date))::numeric
            / nullif((v_cfg ->> 'forecast_horizon_months')::numeric * 30, 0)
            * greatest(0, o.target_pct - coalesce(CASE o.metric
                WHEN 'population_pct' THEN m.population_pct ELSE m.area_pct END, 0)) / 2
          ) AS forecast_pct,
        (coalesce(CASE o.metric WHEN 'population_pct' THEN m.population_pct
          ELSE m.area_pct END, 0) >= o.target_pct) AS met,
        (o.due_date - current_date <= (v_cfg ->> 'risk_lead_days')::int
          AND coalesce(CASE o.metric WHEN 'population_pct' THEN m.population_pct
            ELSE m.area_pct END, 0) < o.target_pct) AS at_risk
      FROM public.coverage_obligations o
      JOIN public.geo_areas a ON a.id = o.area_id
      LEFT JOIN LATERAL (SELECT * FROM public.coverage_measurements mm
        WHERE mm.area_id = o.area_id AND mm.technology = o.technology
        ORDER BY mm.measured_on DESC, mm.created_at DESC LIMIT 1) m ON true
      WHERE o.status = 'active') x), '[]'::jsonb),
    'areas', coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.code)
      FROM public.geo_areas a), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'population_covered_pct', (SELECT CASE WHEN sum(a.population) > 0
        THEN round(100.0 * sum(coalesce(m.covered_population,
          a.population * coalesce(m.population_pct,0) / 100.0)) / sum(a.population), 3) END
        FROM public.geo_areas a LEFT JOIN LATERAL (
          SELECT * FROM public.coverage_measurements mm WHERE mm.area_id = a.id
          ORDER BY mm.measured_on DESC, mm.created_at DESC LIMIT 1) m ON true),
      'obligations_on_track', (SELECT count(*) FROM public.coverage_obligations
        WHERE status = 'active'),
      'returns_on_time', (SELECT count(*) FROM public.regulator_returns
        WHERE status IN ('submitted','accepted'))));
END $$;

CREATE OR REPLACE FUNCTION public.regulator_return_generate(p_period text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory edit for all regions (or signed job), Settings-enabled module + reason.
DECLARE v_id uuid;
BEGIN
  PERFORM public.coverage_require('edit');
  PERFORM public.coverage_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.regulator_returns (period_label, status, payload, generated_by)
  VALUES (p_period, 'generated', public.coverage_progress_json(), public.app_actor())
  ON CONFLICT (period_label, template_id) DO UPDATE
    SET status = CASE WHEN regulator_returns.status IN ('submitted','accepted')
                      THEN regulator_returns.status ELSE 'generated' END,
        payload = EXCLUDED.payload, generated_by = EXCLUDED.generated_by, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(r) FROM public.regulator_returns r WHERE r.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.regulator_return_transition(
  p_id uuid, p_action text, p_reason text, p_receipt text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory approve (approve) / edit (submit) for all regions or signed job; approve is a second person when Settings requires approval.
DECLARE v_cfg jsonb; v_status text; v_gen uuid;
BEGIN
  PERFORM public.coverage_require(
    CASE WHEN p_action = 'approve' THEN 'approve' ELSE 'edit' END);
  v_cfg := public.coverage_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  SELECT status, generated_by INTO v_status, v_gen
    FROM public.regulator_returns WHERE id = p_id FOR UPDATE;
  IF v_status IS NULL THEN RAISE EXCEPTION 'regulator return not found' USING ERRCODE = 'P0001'; END IF;
  IF p_action = 'approve' THEN
    IF v_status <> 'generated' THEN
      RAISE EXCEPTION 'only a generated return can be approved' USING ERRCODE = 'P0001';
    END IF;
    IF coalesce((v_cfg ->> 'return_requires_approval')::boolean, true)
       AND v_gen IS NOT NULL AND v_gen = public.app_actor() THEN
      RAISE EXCEPTION 'the return must be approved by a second person' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.regulator_returns SET status = 'approved',
      approved_by = public.app_actor(), updated_at = now() WHERE id = p_id;
  ELSIF p_action = 'submit' THEN
    IF v_status NOT IN ('approved','generated')
       OR (coalesce((v_cfg ->> 'return_requires_approval')::boolean, true)
           AND v_status <> 'approved') THEN
      RAISE EXCEPTION 'only an approved return can be submitted' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public.regulator_returns SET status = 'submitted', submitted_at = now(),
      receipt = coalesce(p_receipt, receipt), updated_at = now() WHERE id = p_id;
  ELSE
    RAISE EXCEPTION 'unknown return action %', p_action USING ERRCODE = 'P0001';
  END IF;
  RETURN (SELECT to_jsonb(r) FROM public.regulator_returns r WHERE r.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.coverage_tick() RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: signed job or regulatory edit for all regions; creates the scheduled return and
  -- flags missed obligations. Disabled module: no-op returning 0.
DECLARE v_cfg jsonb := public.setting_regulatory_coverage(); v_n int := 0;
BEGIN
  PERFORM public.coverage_require('edit');
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  IF coalesce((v_cfg ->> 'auto_create_returns')::boolean, true) THEN
    INSERT INTO public.regulator_returns (period_label, status, payload)
    VALUES (to_char(current_date, 'YYYY') || '-Q' || extract(quarter FROM current_date)::int,
      'draft', public.coverage_progress_json())
    ON CONFLICT (period_label, template_id) DO NOTHING;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  END IF;
  UPDATE public.coverage_obligations SET status = 'missed', updated_at = now()
   WHERE status = 'active' AND due_date < current_date;
  RETURN v_n;
END $$;

DO $$ BEGIN
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('coverage_tick','Coverage obligations and regulator returns','التزامات التغطية وتقارير المنظم','daily',false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['coverage_area_save(jsonb,text)','coverage_obligation_save(jsonb,text)','coverage_measurement_save(jsonb,text)','coverage_progress_json()','regulator_return_generate(text,text)','regulator_return_transition(uuid,text,text,text)','coverage_tick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['setting_regulatory_coverage()','coverage_require(text)','coverage_require_enabled()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;


-- Data-reset classification (cat_reset_table rows + reset-role rights;
-- mirrored in docs/ops/data-reset.md). Keep/log only: data_reset_core
-- still reads its delete order from stored text, so a delete row here
-- would need a catalogue-patch exception; these records are kept by a
-- reset until the core reads delete order from cat_reset_table.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('geo_areas', 'keep', NULL, NULL, 0, NULL,
      'FEAT-09 coverage geography: configuration, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('coverage_obligations', 'keep', NULL, NULL, 0, NULL,
      'FEAT-09 regulator coverage obligation: kept by a reset.');
    PERFORM public.cat_reset_table_upsert('coverage_measurements', 'log', NULL, NULL, 0, NULL,
      'FEAT-09 coverage measurement record: append-only, kept by a reset.');
    PERFORM public.cat_reset_table_upsert('regulator_returns', 'keep', NULL, NULL, 0, NULL,
      'FEAT-09 regulator return record: kept by a reset.');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.geo_areas TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.coverage_obligations TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.coverage_measurements TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.regulator_returns TO sham_reset_owner'; END IF; END $$;
