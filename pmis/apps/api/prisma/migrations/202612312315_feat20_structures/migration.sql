-- 202612312315_feat20_structures (FEAT-20): tower and roof capacity
-- record. structures (site, asset, type, height, design wind, design
-- standard note, max load, inspected_at, next_due), structure_loads
-- (structure, asset or tenant, height, wind area, weight, state) and
-- structure_assessments (date, utilisation_pct, engineer, file,
-- valid_until). A design or sharing request adding load beyond the last
-- approved assessment requires a new analysis and is blocked until a
-- newer assessment is approved; inspection due creates a maintenance
-- plan job. The system records an engineer's result; it does not
-- calculate structural safety. Settings sites.structures OFF by default
-- with limits and inspection interval; roles CW_ENG, RF_ENG.
-- Depends DOM-30 and FEAT-05 (pushed #4598); FEAT-10 untouched.
-- Mirror: apps/api/prisma/migrations/202612312315_feat20_structures/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.structures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE CASCADE,
  asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL,
  code text NOT NULL UNIQUE,
  type text NOT NULL DEFAULT 'tower' CHECK (type IN ('tower','roof','pole','mast','building')),
  height_m numeric CHECK (height_m IS NULL OR height_m > 0),
  design_wind text NOT NULL DEFAULT '',
  design_standard_note text NOT NULL DEFAULT '',
  max_load_units numeric NOT NULL DEFAULT 0 CHECK (max_load_units >= 0),
  inspected_at date, next_due date,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.structure_loads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  structure_id uuid NOT NULL REFERENCES public.structures(id) ON DELETE CASCADE,
  asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL,
  tenant_id uuid, tenant_name text,
  height_m numeric NOT NULL DEFAULT 0 CHECK (height_m >= 0),
  wind_area_m2 numeric NOT NULL DEFAULT 0 CHECK (wind_area_m2 >= 0),
  weight_kg numeric NOT NULL DEFAULT 0 CHECK (weight_kg >= 0),
  load_units numeric NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'existing'
    CHECK (state IN ('existing','proposed','removed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.structure_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  structure_id uuid NOT NULL REFERENCES public.structures(id) ON DELETE CASCADE,
  assessment_date date NOT NULL DEFAULT current_date,
  utilisation_pct numeric NOT NULL CHECK (utilisation_pct >= 0),
  engineer text NOT NULL DEFAULT '', file_id uuid, file_ref text,
  valid_until date,
  state text NOT NULL DEFAULT 'approved'
    CHECK (state IN ('draft','approved','superseded')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.structure_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  structure_id uuid NOT NULL REFERENCES public.structures(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('new_analysis','inspection_maintenance')),
  title text NOT NULL DEFAULT '',
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','open','done')),
  due_at date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS structure_jobs_open_idx
  ON public.structure_jobs (structure_id, kind) WHERE state IN ('planned','open');

CREATE OR REPLACE FUNCTION public.sites_structures_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('sites.structures');
BEGIN
  RETURN '{"enabled":false,"max_utilisation_pct":100,"inspection_interval_months":24,"roles":["CW_ENG","RF_ENG"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.sites_structures_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.sites_structures_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.structure_load_units(p_height numeric,
  p_wind numeric, p_weight numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT round(coalesce(p_wind,0) * greatest(1, coalesce(p_height,0) / 10)
    + coalesce(p_weight,0) / 1000, 2)
$$;

CREATE OR REPLACE FUNCTION public.structure_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites door, audited.
DECLARE v_id uuid; s record;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sites_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO s FROM public.sites WHERE id = (p ->> 'site_id')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.structures
    (site_id, asset_id, code, type, height_m, design_wind, design_standard_note,
     max_load_units, inspected_at, next_due, state)
  VALUES (s.id, nullif(p ->> 'asset_id','')::uuid,
    coalesce(p ->> 'code', 'STR-' || s.site_code),
    coalesce(p ->> 'type', coalesce(s.tower_type, 'tower')),
    coalesce(nullif(p ->> 'height_m','')::numeric, s.tower_height_m),
    coalesce(p ->> 'design_wind',''), coalesce(p ->> 'design_standard_note',''),
    coalesce(nullif(p ->> 'max_load_units','')::numeric, 0),
    nullif(p ->> 'inspected_at','')::date,
    coalesce(nullif(p ->> 'next_due','')::date,
      nullif(p ->> 'inspected_at','')::date
        + (coalesce((public.sites_structures_cfg() ->> 'inspection_interval_months')::int, 24)
           || ' months')::interval),
    coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET site_id = EXCLUDED.site_id,
    asset_id = EXCLUDED.asset_id, type = EXCLUDED.type, height_m = EXCLUDED.height_m,
    design_wind = EXCLUDED.design_wind,
    design_standard_note = EXCLUDED.design_standard_note,
    max_load_units = EXCLUDED.max_load_units, inspected_at = EXCLUDED.inspected_at,
    next_due = EXCLUDED.next_due, state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN public.structure_json(v_id);
END $$;

CREATE OR REPLACE FUNCTION public.structure_assessment_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites door, audited; records the engineer's result only.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sites_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'state','approved') = 'approved' THEN
    UPDATE public.structure_assessments SET state = 'superseded', updated_at = now()
     WHERE structure_id = (p ->> 'structure_id')::uuid AND state = 'approved';
  END IF;
  INSERT INTO public.structure_assessments
    (structure_id, assessment_date, utilisation_pct, engineer, file_id, file_ref,
     valid_until, state)
  VALUES ((p ->> 'structure_id')::uuid,
    coalesce(nullif(p ->> 'assessment_date','')::date, current_date),
    (p ->> 'utilisation_pct')::numeric, coalesce(p ->> 'engineer',''),
    nullif(p ->> 'file_id','')::uuid, p ->> 'file_ref',
    nullif(p ->> 'valid_until','')::date, coalesce(p ->> 'state','approved'))
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.structure_assessments x WHERE x.id = v_id);
END $$;

-- Capacity check: projected utilisation against the limit and the last
-- approved assessment validity. Blocked checks require a new analysis.
CREATE OR REPLACE FUNCTION public.structure_check(p_structure uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites door.
DECLARE st record; a record; v_current numeric; v_added numeric;
  v_projected numeric; v_limit numeric; v_valid boolean; v_allowed boolean;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sites_structures_gate(false);
  SELECT * INTO st FROM public.structures WHERE id = p_structure;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO a FROM public.structure_assessments
   WHERE structure_id = p_structure AND state = 'approved'
   ORDER BY assessment_date DESC LIMIT 1;
  SELECT coalesce(sum(load_units), 0) INTO v_current FROM public.structure_loads
   WHERE structure_id = p_structure AND state <> 'removed';
  v_added := public.structure_load_units(
    nullif(p ->> 'height_m','')::numeric, nullif(p ->> 'wind_area_m2','')::numeric,
    nullif(p ->> 'weight_kg','')::numeric);
  v_projected := CASE WHEN st.max_load_units > 0
    THEN round(100 * (v_current + v_added) / st.max_load_units, 2) ELSE 100 END;
  v_limit := coalesce((public.sites_structures_cfg() ->> 'max_utilisation_pct')::numeric, 100);
  v_valid := a.id IS NOT NULL AND (a.valid_until IS NULL OR a.valid_until >= current_date);
  v_allowed := v_valid AND v_projected <= v_limit;
  IF NOT v_allowed THEN
    INSERT INTO public.structure_jobs (structure_id, kind, title, state, due_at)
    VALUES (p_structure, 'new_analysis',
      'New structural analysis required for ' || st.code, 'planned', current_date + 30)
    ON CONFLICT (structure_id, kind) WHERE state IN ('planned','open') DO NOTHING;
  END IF;
  RETURN jsonb_build_object('structure_id', p_structure, 'allowed', v_allowed,
    'blocked', NOT v_allowed, 'requires_new_analysis', NOT v_allowed,
    'current_load_units', v_current, 'added_load_units', v_added,
    'max_load_units', st.max_load_units,
    'projected_utilisation_pct', v_projected, 'limit_pct', v_limit,
    'assessment_utilisation_pct', a.utilisation_pct,
    'assessment_valid', v_valid, 'assessment_valid_until', a.valid_until,
    'reason', CASE WHEN NOT v_valid
        THEN 'No valid approved structural assessment; a new analysis is required.'
      WHEN v_projected > v_limit
        THEN 'Projected utilisation is above the limit; blocked until a newer assessment is approved.'
      ELSE 'Within the last approved assessment limit.' END);
END $$;

-- Adding a load enforces the check: above the limit it is refused.
CREATE OR REPLACE FUNCTION public.structure_load_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites door, audited.
DECLARE v_check jsonb; v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sites_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'state','existing') <> 'removed' THEN
    v_check := public.structure_check((p ->> 'structure_id')::uuid, p);
    IF NOT (v_check ->> 'allowed')::boolean THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object(
        'detail', v_check ->> 'reason', 'check', v_check));
    END IF;
  END IF;
  INSERT INTO public.structure_loads
    (structure_id, asset_id, tenant_id, tenant_name, height_m, wind_area_m2,
     weight_kg, load_units, state)
  VALUES ((p ->> 'structure_id')::uuid, nullif(p ->> 'asset_id','')::uuid,
    nullif(p ->> 'tenant_id','')::uuid, p ->> 'tenant_name',
    coalesce(nullif(p ->> 'height_m','')::numeric, 0),
    coalesce(nullif(p ->> 'wind_area_m2','')::numeric, 0),
    coalesce(nullif(p ->> 'weight_kg','')::numeric, 0),
    public.structure_load_units(nullif(p ->> 'height_m','')::numeric,
      nullif(p ->> 'wind_area_m2','')::numeric, nullif(p ->> 'weight_kg','')::numeric),
    coalesce(p ->> 'state','existing'))
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.structure_loads x WHERE x.id = v_id)
    || jsonb_build_object('check', v_check);
END $$;

-- Inspection due creates a maintenance plan job, once while open.
CREATE OR REPLACE FUNCTION public.structure_inspection_run(p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites door, audited.
DECLARE n int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.sites_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.structure_jobs (structure_id, kind, title, state, due_at)
  SELECT id, 'inspection_maintenance',
    'Inspection maintenance plan for ' || code, 'planned', next_due
    FROM public.structures
   WHERE state = 'active' AND next_due IS NOT NULL
     AND next_due <= current_date + 90
  ON CONFLICT (structure_id, kind) WHERE state IN ('planned','open') DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('maintenance_plans_created', n);
END $$;

CREATE OR REPLACE FUNCTION public.structure_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites read door; height diagram bands and free positions.
BEGIN
  RETURN (SELECT to_jsonb(st) || jsonb_build_object(
      'site_code', s.site_code,
      'loads', coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.height_m DESC)
        FROM public.structure_loads l WHERE l.structure_id = st.id), '[]'::jsonb),
      'assessments', coalesce((SELECT jsonb_agg(to_jsonb(a)
          ORDER BY a.assessment_date DESC)
        FROM public.structure_assessments a WHERE a.structure_id = st.id), '[]'::jsonb),
      'current_load_units', coalesce((SELECT sum(load_units) FROM public.structure_loads
        WHERE structure_id = st.id AND state <> 'removed'), 0),
      'height_bands', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'from_m', band, 'to_m', least(band + 5, st.height_m),
          'free', NOT EXISTS (SELECT 1 FROM public.structure_loads l
            WHERE l.structure_id = st.id AND l.state <> 'removed'
              AND l.height_m >= band AND l.height_m < band + 5)) ORDER BY band)
        FROM generate_series(0, greatest(0, ceil(coalesce(st.height_m,0))::int - 1), 5) band),
        '[]'::jsonb),
      'inspection_overdue', (st.next_due IS NOT NULL AND st.next_due < current_date))
    FROM public.structures st JOIN public.sites s ON s.id = st.site_id
   WHERE st.id = p_id);
END $$;

CREATE OR REPLACE FUNCTION public.structures_dashboard_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites read door.
BEGIN
  RETURN jsonb_build_object(
    'settings', public.sites_structures_cfg(),
    'structures', coalesce((SELECT jsonb_agg(public.structure_json(st.id) ORDER BY st.code)
      FROM public.structures st), '[]'::jsonb),
    'jobs', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.structure_jobs x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'structures', (SELECT count(*) FROM public.structures WHERE state = 'active'),
      'structures_over_limit', (SELECT count(*) FROM public.structures st
        WHERE st.max_load_units > 0 AND coalesce((SELECT sum(load_units)
          FROM public.structure_loads l
         WHERE l.structure_id = st.id AND l.state <> 'removed'), 0)
          > st.max_load_units
            * coalesce((public.sites_structures_cfg() ->> 'max_utilisation_pct')::numeric, 100)
            / 100),
      'inspections_overdue', (SELECT count(*) FROM public.structures
                               WHERE state = 'active' AND next_due < current_date),
      'new_analysis_required', (SELECT count(*) FROM public.structure_jobs
                                 WHERE kind = 'new_analysis' AND state IN ('planned','open'))));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['structures','structure_loads','structure_assessments','structure_jobs'] LOOP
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
  ('sites.structures','sites','object',
   '{"enabled":false,"max_utilisation_pct":100,"inspection_interval_months":24,"roles":["CW_ENG","RF_ENG"]}'::jsonb,
   NULL,'/settings/sites/structures',
   'Tower and roof capacity limits and inspection interval; engineer assessments are recorded, not calculated.',
   '202612312315 FEAT-20',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"sites/structures","label_en":"Structures","label_ar":"الهياكل","order":50}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['sites_structures_cfg()','sites_structures_gate(boolean)','structure_load_units(numeric,numeric,numeric)','structure_save(jsonb,text)','structure_assessment_save(jsonb,text)','structure_check(uuid,jsonb)','structure_load_save(jsonb,text)','structure_inspection_run(text)','structure_json(uuid)','structures_dashboard_json()'] LOOP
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
