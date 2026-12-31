-- 202612312319_feat25_environment (FEAT-25): environment aspects, waste
-- chain and calculated emissions. Registers environmental_aspects
-- (activity, impact, score, control) and waste_transfers (site,
-- asset/disposal, type, kg, hauler, facility, manifest file, received
-- date); versioned emission factors with dates; emission readings from
-- energy (FEAT-11) and vehicle fuel fill the calculation, which
-- snapshots the factor valid for the period so changing a factor for
-- next year does not change last year's figure. A disposal cannot close
-- without its manifest while the setting is on; a missing manifest after
-- the alert days is listed. Settings environment.esg OFF by default;
-- role HSE_MANAGER. Depends: FEAT-11 (energy readings arrive as
-- emission_readings rows), fleet fuel likewise.
-- Mirror: apps/api/prisma/migrations/202612312319_feat25_environment/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.environmental_aspects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  activity text NOT NULL DEFAULT '',
  impact text NOT NULL DEFAULT '',
  severity int NOT NULL DEFAULT 1 CHECK (severity BETWEEN 1 AND 5),
  likelihood int NOT NULL DEFAULT 1 CHECK (likelihood BETWEEN 1 AND 5),
  score int NOT NULL DEFAULT 1 CHECK (score BETWEEN 1 AND 25),
  control_text text NOT NULL DEFAULT '',
  owner_id uuid,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.waste_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  site_id uuid,
  disposal_request_id uuid,
  asset_ref text NOT NULL DEFAULT '',
  waste_type text NOT NULL DEFAULT 'other'
    CHECK (waste_type IN ('battery','oil','equipment','other')),
  kg numeric NOT NULL DEFAULT 0 CHECK (kg >= 0),
  recycled_kg numeric NOT NULL DEFAULT 0 CHECK (recycled_kg >= 0),
  hauler text NOT NULL DEFAULT '',
  facility text NOT NULL DEFAULT '',
  manifest_ref text,
  manifest_file_id uuid,
  shipped_at date, received_at date,
  state text NOT NULL DEFAULT 'planned'
    CHECK (state IN ('planned','shipped','received','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (recycled_kg <= kg));
CREATE TABLE IF NOT EXISTS public.emission_factors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL,
  source_kind text NOT NULL
    CHECK (source_kind IN ('diesel','grid','solar','vehicle_fuel','gas','other')),
  unit text NOT NULL DEFAULT 'litre',
  factor_kg_co2e numeric NOT NULL CHECK (factor_kg_co2e >= 0),
  valid_from date NOT NULL,
  valid_to date,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_kind, valid_from),
  CHECK (valid_to IS NULL OR valid_to >= valid_from));
CREATE TABLE IF NOT EXISTS public.emission_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid,
  source_kind text NOT NULL
    CHECK (source_kind IN ('diesel','grid','solar','vehicle_fuel','gas','other')),
  quantity numeric NOT NULL CHECK (quantity >= 0),
  unit text NOT NULL DEFAULT 'litre',
  period_from date NOT NULL, period_to date NOT NULL,
  source_ref text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to >= period_from));
CREATE TABLE IF NOT EXISTS public.emission_calculations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid,
  source_kind text NOT NULL,
  period_from date NOT NULL, period_to date NOT NULL,
  quantity numeric NOT NULL DEFAULT 0,
  factor_id uuid REFERENCES public.emission_factors(id) ON DELETE SET NULL,
  factor_kg_co2e numeric NOT NULL DEFAULT 0,
  co2e_kg numeric NOT NULL DEFAULT 0,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, source_kind, period_from, period_to));

CREATE OR REPLACE FUNCTION public.environment_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('environment.esg');
BEGIN
  RETURN '{"enabled":false,"manifest_alert_days":14,"roles":["HSE_MANAGER"]}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.environment_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.environment_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.environmental_aspect_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited; score is severity times likelihood.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.environmental_aspects
    (code, activity, impact, severity, likelihood, score, control_text, owner_id, state)
  VALUES (coalesce(p ->> 'code', 'EA-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    coalesce(p ->> 'activity',''), coalesce(p ->> 'impact',''),
    coalesce((p ->> 'severity')::int, 1), coalesce((p ->> 'likelihood')::int, 1),
    coalesce((p ->> 'severity')::int, 1) * coalesce((p ->> 'likelihood')::int, 1),
    coalesce(p ->> 'control_text',''), nullif(p ->> 'owner_id','')::uuid,
    coalesce(p ->> 'state','active'))
  ON CONFLICT (code) DO UPDATE SET activity = EXCLUDED.activity,
    impact = EXCLUDED.impact, severity = EXCLUDED.severity,
    likelihood = EXCLUDED.likelihood, score = EXCLUDED.score,
    control_text = EXCLUDED.control_text, owner_id = EXCLUDED.owner_id,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.environmental_aspects x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.waste_transfer_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.waste_transfers
    (code, site_id, disposal_request_id, asset_ref, waste_type, kg, recycled_kg,
     hauler, facility, manifest_ref, manifest_file_id, shipped_at, received_at, state)
  VALUES (coalesce(p ->> 'code', 'WT-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    nullif(p ->> 'site_id','')::uuid,
    nullif(p ->> 'disposal_request_id','')::uuid,
    coalesce(p ->> 'asset_ref',''), coalesce(p ->> 'waste_type','other'),
    coalesce((p ->> 'kg')::numeric, 0),
    coalesce((p ->> 'recycled_kg')::numeric, 0),
    coalesce(p ->> 'hauler',''), coalesce(p ->> 'facility',''),
    p ->> 'manifest_ref', nullif(p ->> 'manifest_file_id','')::uuid,
    nullif(p ->> 'shipped_at','')::date, nullif(p ->> 'received_at','')::date,
    coalesce(p ->> 'state','planned'))
  ON CONFLICT (code) DO UPDATE SET site_id = EXCLUDED.site_id,
    disposal_request_id = EXCLUDED.disposal_request_id,
    asset_ref = EXCLUDED.asset_ref, waste_type = EXCLUDED.waste_type,
    kg = EXCLUDED.kg, recycled_kg = EXCLUDED.recycled_kg,
    hauler = EXCLUDED.hauler, facility = EXCLUDED.facility,
    manifest_ref = EXCLUDED.manifest_ref,
    manifest_file_id = EXCLUDED.manifest_file_id,
    shipped_at = EXCLUDED.shipped_at, received_at = EXCLUDED.received_at,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.waste_transfers x WHERE x.id = v_id);
END $$;

-- A waste transfer closes only with its manifest and a received date.
CREATE OR REPLACE FUNCTION public.waste_transfer_close(
  p_id uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited.
DECLARE v_manifest text; v_received date;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT coalesce(p ->> 'manifest_ref', manifest_ref),
         coalesce(nullif(p ->> 'received_at','')::date, received_at)
    INTO v_manifest, v_received
    FROM public.waste_transfers WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF coalesce(btrim(v_manifest),'') = '' OR v_received IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A waste transfer cannot close without its manifest and received date.'));
  END IF;
  UPDATE public.waste_transfers SET manifest_ref = v_manifest,
    received_at = v_received, state = 'closed', updated_at = now()
  WHERE id = p_id;
  RETURN (SELECT to_jsonb(x) FROM public.waste_transfers x WHERE x.id = p_id);
END $$;

-- A disposal cannot close without its manifest while the setting is on.
CREATE OR REPLACE FUNCTION public.disposal_manifest_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF coalesce((public.environment_cfg() ->> 'enabled')::boolean, false)
     AND NEW.state = 'disposed' AND OLD.state IS DISTINCT FROM 'disposed'
     AND NOT EXISTS (SELECT 1 FROM public.waste_transfers w
       WHERE w.disposal_request_id = NEW.id
         AND coalesce(btrim(w.manifest_ref),'') <> ''
         AND w.received_at IS NOT NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'A disposal cannot close without its waste manifest.'));
  END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF to_regclass('public.asset_disposal_requests') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS disposal_manifest_guard_trg
      ON public.asset_disposal_requests;
    CREATE TRIGGER disposal_manifest_guard_trg
      BEFORE UPDATE OF state ON public.asset_disposal_requests
      FOR EACH ROW EXECUTE FUNCTION public.disposal_manifest_guard();
  END IF;
END $$;

-- Versioned factors: a new factor closes the previous one the day before.
CREATE OR REPLACE FUNCTION public.emission_factor_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited.
DECLARE v_id uuid; v_from date := nullif(p ->> 'valid_from','')::date;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_from IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail','A factor needs its valid-from date.'));
  END IF;
  UPDATE public.emission_factors SET valid_to = v_from - 1, updated_at = now()
   WHERE source_kind = p ->> 'source_kind' AND valid_from < v_from
     AND (valid_to IS NULL OR valid_to >= v_from);
  INSERT INTO public.emission_factors
    (code, source_kind, unit, factor_kg_co2e, valid_from, valid_to)
  VALUES (coalesce(p ->> 'code',
      (p ->> 'source_kind') || '-' || v_from::text),
    p ->> 'source_kind', coalesce(p ->> 'unit','litre'),
    (p ->> 'factor_kg_co2e')::numeric, v_from,
    nullif(p ->> 'valid_to','')::date)
  ON CONFLICT (source_kind, valid_from) DO UPDATE SET
    code = EXCLUDED.code, unit = EXCLUDED.unit,
    factor_kg_co2e = EXCLUDED.factor_kg_co2e, valid_to = EXCLUDED.valid_to,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.emission_factors x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.emission_reading_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited; energy and vehicle fuel fill readings.
DECLARE v_id uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.emission_readings
    (site_id, source_kind, quantity, unit, period_from, period_to, source_ref)
  VALUES (nullif(p ->> 'site_id','')::uuid, p ->> 'source_kind',
    (p ->> 'quantity')::numeric, coalesce(p ->> 'unit','litre'),
    (p ->> 'period_from')::date, (p ->> 'period_to')::date, p ->> 'source_ref')
  ON CONFLICT (source_ref) DO UPDATE SET quantity = EXCLUDED.quantity,
    period_from = EXCLUDED.period_from, period_to = EXCLUDED.period_to,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.emission_readings x WHERE x.id = v_id);
END $$;

-- Calculated emissions snapshot the factor valid for the period, so a
-- later factor never rewrites an earlier period figure.
CREATE OR REPLACE FUNCTION public.esg_calculate(
  p_from date, p_to date, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door, audited.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.environment_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.emission_calculations
    (site_id, source_kind, period_from, period_to, quantity,
     factor_id, factor_kg_co2e, co2e_kg, calculated_at)
  SELECT r.site_id, r.source_kind, p_from, p_to, sum(r.quantity),
    f.id, coalesce(f.factor_kg_co2e, 0),
    sum(r.quantity) * coalesce(f.factor_kg_co2e, 0), now()
  FROM public.emission_readings r
  LEFT JOIN LATERAL (
    SELECT * FROM public.emission_factors ef
    WHERE ef.source_kind = r.source_kind AND ef.valid_from <= p_to
      AND (ef.valid_to IS NULL OR ef.valid_to >= p_from)
    ORDER BY ef.valid_from DESC LIMIT 1) f ON true
  WHERE r.period_from >= p_from AND r.period_to <= p_to
  GROUP BY r.site_id, r.source_kind, f.id, f.factor_kg_co2e
  ON CONFLICT (site_id, source_kind, period_from, period_to) DO UPDATE SET
    quantity = EXCLUDED.quantity, factor_id = EXCLUDED.factor_id,
    factor_kg_co2e = EXCLUDED.factor_kg_co2e, co2e_kg = EXCLUDED.co2e_kg,
    calculated_at = now(), updated_at = now();
  RETURN public.esg_dashboard_json(p_from, p_to);
END $$;

CREATE OR REPLACE FUNCTION public.esg_dashboard_json(
  p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: HSE door; Sources, Waste and Trend for the ESG page.
DECLARE v_alert int := coalesce(
  (public.environment_cfg() ->> 'manifest_alert_days')::int, 14);
BEGIN
  PERFORM public.environment_gate(false);
  RETURN jsonb_build_object(
    'aspects', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.score DESC)
      FROM public.environmental_aspects x), '[]'::jsonb),
    'waste_transfers', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.shipped_at)
      FROM public.waste_transfers x), '[]'::jsonb),
    'transfers_without_manifest', coalesce((SELECT jsonb_agg(to_jsonb(x)
        ORDER BY x.shipped_at)
      FROM public.waste_transfers x
      WHERE x.state IN ('shipped','received')
        AND coalesce(btrim(x.manifest_ref),'') = ''
        AND x.shipped_at IS NOT NULL
        AND x.shipped_at + v_alert < current_date), '[]'::jsonb),
    'factors', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.source_kind, x.valid_from)
      FROM public.emission_factors x), '[]'::jsonb),
    'calculations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.period_from)
      FROM public.emission_calculations x
      WHERE (p_from IS NULL OR x.period_from >= p_from)
        AND (p_to IS NULL OR x.period_to <= p_to)), '[]'::jsonb),
    'trend', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'period_from', x.period_from, 'period_to', x.period_to,
        'co2e_kg', sum(x.co2e_kg)) ORDER BY x.period_from)
      FROM public.emission_calculations x
      GROUP BY x.period_from, x.period_to), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'co2e_kg', (SELECT coalesce(sum(co2e_kg),0) FROM public.emission_calculations
        WHERE (p_from IS NULL OR period_from >= p_from)
          AND (p_to IS NULL OR period_to <= p_to)),
      'co2e_per_site', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'site_id', site_id, 'co2e_kg', sum(co2e_kg)))
        FROM public.emission_calculations GROUP BY site_id), '[]'::jsonb),
      'recycled_pct', (SELECT CASE WHEN coalesce(sum(kg),0) = 0 THEN 0
          ELSE round(100.0 * sum(recycled_kg) / sum(kg)) END
        FROM public.waste_transfers WHERE state IN ('received','closed')),
      'transfers_without_manifest', (SELECT count(*) FROM public.waste_transfers
        WHERE state IN ('shipped','received')
          AND coalesce(btrim(manifest_ref),'') = '')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['environmental_aspects','waste_transfers','emission_factors','emission_readings','emission_calculations'] LOOP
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
  ('environment.esg','hse','object',
   '{"enabled":false,"manifest_alert_days":14,"roles":["HSE_MANAGER"]}'::jsonb,
   NULL,'/settings/hse/environment',
   'Environment manifest alert days and HSE role; emission factors are versioned registers.',
   '202612312319 FEAT-25',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"hse/environment","label_en":"Environment","label_ar":"البيئة","order":52}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['environment_cfg()','environment_gate(boolean)','environmental_aspect_save(jsonb,text)','waste_transfer_save(jsonb,text)','waste_transfer_close(uuid,jsonb,text)','disposal_manifest_guard()','emission_factor_save(jsonb,text)','emission_reading_save(jsonb,text)','esg_calculate(date,date,text)','esg_dashboard_json(date,date)'] LOOP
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
