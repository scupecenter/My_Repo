-- 202612312307_feat08_spectrum_licences (FEAT-08): spectrum, station
-- licences, emission compliance and fees. Registers for spectrum licences
-- (band, holder, area, expiry, conditions, yearly fee), station licences
-- (site, cell/link, power, height, certificate) and emission assessments.
-- On-Air gate checks a valid licence and assessment (warn/block from
-- Settings regulatory.spectrum, OFF by default); in block mode On-Air is
-- refused and the reason names the missing record. Expiry radar at
-- 180/90/30 days; a design band outside the licensed range is refused;
-- a due fee creates one invoice draft; changed power or antenna height
-- asks for a new emission assessment.
-- Mirror: apps/api/prisma/migrations/202612312307_feat08_spectrum_licences/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.spectrum_licences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  licence_no text NOT NULL UNIQUE, authority text NOT NULL,
  band_low_mhz numeric NOT NULL, band_high_mhz numeric NOT NULL,
  technology text, area text, holder text NOT NULL,
  valid_from date NOT NULL, valid_to date NOT NULL,
  conditions text, fee numeric, currency text NOT NULL DEFAULT 'LYD',
  fee_due date, file_id uuid,
  state text NOT NULL DEFAULT 'active'
    CHECK (state IN ('draft','active','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (band_high_mhz > band_low_mhz), CHECK (valid_to >= valid_from));
CREATE TABLE IF NOT EXISTS public.station_licences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, cell_id uuid, link_id uuid,
  spectrum_licence_id uuid NOT NULL REFERENCES public.spectrum_licences(id),
  power_w numeric, antenna_height_m numeric, certificate_no text,
  valid_from date NOT NULL DEFAULT current_date, valid_to date NOT NULL,
  state text NOT NULL DEFAULT 'active'
    CHECK (state IN ('draft','active','expired','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (valid_to >= valid_from));
CREATE INDEX IF NOT EXISTS station_licences_site ON public.station_licences (site_id, valid_to);
CREATE TABLE IF NOT EXISTS public.emission_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, station_licence_id uuid REFERENCES public.station_licences(id),
  method text, result text CHECK (result IN ('compliant','non_compliant','due')),
  limit_value numeric, measured_value numeric, distance_m numeric,
  assessor text, assessed_at date, next_due date, file_id uuid,
  state text NOT NULL DEFAULT 'valid' CHECK (state IN ('valid','due','expired')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS emission_assessments_site ON public.emission_assessments (site_id, next_due);
CREATE TABLE IF NOT EXISTS public.spectrum_fee_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  spectrum_licence_id uuid NOT NULL REFERENCES public.spectrum_licences(id),
  fee_due date NOT NULL, amount numeric NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','paid','cancelled')),
  invoice_ref text, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (spectrum_licence_id, fee_due));

CREATE OR REPLACE FUNCTION public.spectrum_licence_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF / regulatory door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.spectrum_licences (id, licence_no, authority, band_low_mhz,
      band_high_mhz, technology, area, holder, valid_from, valid_to, conditions,
      fee, currency, fee_due, file_id, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()), p ->> 'licence_no',
    p ->> 'authority', (p ->> 'band_low_mhz')::numeric, (p ->> 'band_high_mhz')::numeric,
    p ->> 'technology', p ->> 'area', p ->> 'holder',
    (p ->> 'valid_from')::date, (p ->> 'valid_to')::date, p ->> 'conditions',
    nullif(p ->> 'fee','')::numeric, coalesce(p ->> 'currency','LYD'),
    nullif(p ->> 'fee_due','')::date, nullif(p ->> 'file_id','')::uuid,
    coalesce(p ->> 'state','active'))
  ON CONFLICT (id) DO UPDATE SET licence_no = EXCLUDED.licence_no,
    authority = EXCLUDED.authority, band_low_mhz = EXCLUDED.band_low_mhz,
    band_high_mhz = EXCLUDED.band_high_mhz, technology = EXCLUDED.technology,
    area = EXCLUDED.area, holder = EXCLUDED.holder, valid_from = EXCLUDED.valid_from,
    valid_to = EXCLUDED.valid_to, conditions = EXCLUDED.conditions, fee = EXCLUDED.fee,
    currency = EXCLUDED.currency, fee_due = EXCLUDED.fee_due, file_id = EXCLUDED.file_id,
    state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.spectrum_licences x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.station_licence_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF / regulatory door, audited. Changed power or antenna
  -- height asks for a new emission assessment (state due).
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid; v_old record; v_reassess boolean := false;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF v_id IS NOT NULL THEN
    SELECT power_w, antenna_height_m INTO v_old FROM public.station_licences WHERE id = v_id;
    v_reassess := v_old IS NOT NULL AND (
      v_old.power_w IS DISTINCT FROM nullif(p ->> 'power_w','')::numeric
      OR v_old.antenna_height_m IS DISTINCT FROM nullif(p ->> 'antenna_height_m','')::numeric);
  END IF;
  INSERT INTO public.station_licences (id, site_id, cell_id, link_id, spectrum_licence_id,
      power_w, antenna_height_m, certificate_no, valid_from, valid_to, state)
  VALUES (coalesce(v_id, gen_random_uuid()), (p ->> 'site_id')::uuid,
    nullif(p ->> 'cell_id','')::uuid, nullif(p ->> 'link_id','')::uuid,
    (p ->> 'spectrum_licence_id')::uuid, nullif(p ->> 'power_w','')::numeric,
    nullif(p ->> 'antenna_height_m','')::numeric, p ->> 'certificate_no',
    coalesce(nullif(p ->> 'valid_from','')::date, current_date),
    (p ->> 'valid_to')::date, coalesce(p ->> 'state','active'))
  ON CONFLICT (id) DO UPDATE SET site_id = EXCLUDED.site_id, cell_id = EXCLUDED.cell_id,
    link_id = EXCLUDED.link_id, spectrum_licence_id = EXCLUDED.spectrum_licence_id,
    power_w = EXCLUDED.power_w, antenna_height_m = EXCLUDED.antenna_height_m,
    certificate_no = EXCLUDED.certificate_no, valid_from = EXCLUDED.valid_from,
    valid_to = EXCLUDED.valid_to, state = EXCLUDED.state, updated_at = now()
  RETURNING id INTO v_id;
  IF v_reassess THEN
    INSERT INTO public.emission_assessments (site_id, station_licence_id, result, state, next_due)
    VALUES ((p ->> 'site_id')::uuid, v_id, 'due', 'due', current_date + 30);
  END IF;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('reassessment_due', v_reassess)
    FROM public.station_licences x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.emission_assessment_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: RF / regulatory door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.emission_assessments (id, site_id, station_licence_id, method,
      result, limit_value, measured_value, distance_m, assessor, assessed_at,
      next_due, file_id, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    (p ->> 'site_id')::uuid, nullif(p ->> 'station_licence_id','')::uuid,
    p ->> 'method', p ->> 'result', nullif(p ->> 'limit_value','')::numeric,
    nullif(p ->> 'measured_value','')::numeric, nullif(p ->> 'distance_m','')::numeric,
    p ->> 'assessor', nullif(p ->> 'assessed_at','')::date,
    nullif(p ->> 'next_due','')::date, nullif(p ->> 'file_id','')::uuid,
    coalesce(p ->> 'state','valid'))
  ON CONFLICT (id) DO UPDATE SET method = EXCLUDED.method, result = EXCLUDED.result,
    limit_value = EXCLUDED.limit_value, measured_value = EXCLUDED.measured_value,
    distance_m = EXCLUDED.distance_m, assessor = EXCLUDED.assessor,
    assessed_at = EXCLUDED.assessed_at, next_due = EXCLUDED.next_due,
    file_id = EXCLUDED.file_id, state = EXCLUDED.state
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.emission_assessments x WHERE x.id = v_id);
END $$;

-- The check behind the site/RF badge and the On-Air gate: it names every
-- missing or expired record instead of a bare yes/no.
CREATE OR REPLACE FUNCTION public.spectrum_check(p_site uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory read door.
DECLARE v_missing jsonb := '[]'::jsonb; v_station int; v_emission int;
BEGIN
  SELECT count(*) INTO v_station FROM public.station_licences sl
    JOIN public.spectrum_licences sp ON sp.id = sl.spectrum_licence_id
   WHERE sl.site_id = p_site AND sl.state = 'active' AND sp.state = 'active'
     AND sl.valid_from <= current_date AND sl.valid_to >= current_date
     AND sp.valid_from <= current_date AND sp.valid_to >= current_date;
  IF v_station = 0 THEN
    v_missing := v_missing || jsonb_build_array(jsonb_build_object(
      'record', 'station_licence', 'site_id', p_site,
      'detail', 'no valid station licence linked to an active spectrum licence'));
  END IF;
  SELECT count(*) INTO v_emission FROM public.emission_assessments
   WHERE site_id = p_site AND state = 'valid' AND result = 'compliant'
     AND (next_due IS NULL OR next_due >= current_date);
  IF v_emission = 0 THEN
    v_missing := v_missing || jsonb_build_array(jsonb_build_object(
      'record', 'emission_assessment', 'site_id', p_site,
      'detail', 'no valid compliant emission assessment'));
  END IF;
  RETURN jsonb_build_object('site_id', p_site, 'valid', jsonb_array_length(v_missing) = 0,
    'missing', v_missing,
    'station_licences', coalesce((SELECT jsonb_agg(to_jsonb(sl))
      FROM public.station_licences sl WHERE sl.site_id = p_site), '[]'::jsonb),
    'emission_assessments', coalesce((SELECT jsonb_agg(to_jsonb(e))
      FROM public.emission_assessments e WHERE e.site_id = p_site), '[]'::jsonb));
END $$;

-- On-Air gate: block mode refuses and names the missing record; warn
-- mode returns the warnings. A design band outside the licensed range
-- of the site's station licence is refused in both modes.
CREATE OR REPLACE FUNCTION public.spectrum_on_air_gate(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: On-Air gate door (gate conditions engine calls this).
DECLARE v_check jsonb; v_mode text := coalesce(p ->> 'gate_mode','warn'); v_band record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  v_check := public.spectrum_check((p ->> 'site_id')::uuid);
  IF p ? 'band_low_mhz' AND p ? 'band_high_mhz' THEN
    SELECT sp.licence_no, sp.band_low_mhz, sp.band_high_mhz INTO v_band
      FROM public.station_licences sl
      JOIN public.spectrum_licences sp ON sp.id = sl.spectrum_licence_id
     WHERE sl.site_id = (p ->> 'site_id')::uuid AND sl.state = 'active'
       AND sp.band_low_mhz <= (p ->> 'band_low_mhz')::numeric
       AND sp.band_high_mhz >= (p ->> 'band_high_mhz')::numeric
     LIMIT 1;
    IF v_band IS NULL THEN
      RAISE EXCEPTION 'design band %-% MHz is outside the licensed range for this site (missing record: spectrum_licence covering the band)',
        p ->> 'band_low_mhz', p ->> 'band_high_mhz' USING ERRCODE = 'validation_failed';
    END IF;
  END IF;
  IF NOT (v_check ->> 'valid')::boolean AND v_mode = 'block' THEN
    RAISE EXCEPTION 'On-Air refused: missing %',
      (SELECT string_agg(m ->> 'record' || ' (' || (m ->> 'detail') || ')', '; ')
         FROM jsonb_array_elements(v_check -> 'missing') m)
      USING ERRCODE = 'validation_failed';
  END IF;
  RETURN jsonb_build_object('allowed', true, 'gate_mode', v_mode,
    'warnings', v_check -> 'missing', 'check', v_check);
END $$;

CREATE OR REPLACE FUNCTION public.spectrum_expiry_radar(p_lead_days int DEFAULT 180)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: expiry radar read door (180/90/30 day buckets).
BEGIN
  RETURN jsonb_build_object(
    'lead_days', p_lead_days,
    'spectrum_licences', coalesce((SELECT jsonb_agg(to_jsonb(x) || jsonb_build_object(
        'days_left', x.valid_to - current_date,
        'bucket', CASE WHEN x.valid_to - current_date <= 30 THEN 30
                       WHEN x.valid_to - current_date <= 90 THEN 90 ELSE 180 END)
        ORDER BY x.valid_to)
      FROM public.spectrum_licences x
     WHERE x.state = 'active' AND x.valid_to <= current_date + p_lead_days), '[]'::jsonb),
    'station_licences', coalesce((SELECT jsonb_agg(to_jsonb(x) || jsonb_build_object(
        'days_left', x.valid_to - current_date) ORDER BY x.valid_to)
      FROM public.station_licences x
     WHERE x.state = 'active' AND x.valid_to <= current_date + p_lead_days), '[]'::jsonb),
    'emission_due', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_due)
      FROM public.emission_assessments x
     WHERE x.state IN ('valid','due') AND x.next_due IS NOT NULL
       AND x.next_due <= current_date + p_lead_days), '[]'::jsonb),
    'fees_due', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.fee_due)
      FROM public.spectrum_licences x
     WHERE x.state = 'active' AND x.fee_due IS NOT NULL
       AND x.fee_due <= current_date + p_lead_days), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.spectrum_fee_drafts_create(p_lead_days int, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance door; one invoice draft per licence and due date.
DECLARE v_created int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.spectrum_fee_drafts (spectrum_licence_id, fee_due, amount, currency,
      invoice_ref)
  SELECT id, fee_due, fee, currency, 'SPECTRUM-FEE-' || licence_no
    FROM public.spectrum_licences
   WHERE state = 'active' AND fee IS NOT NULL AND fee_due IS NOT NULL
     AND fee_due <= current_date + coalesce(p_lead_days, 90)
  ON CONFLICT (spectrum_licence_id, fee_due) DO NOTHING;
  GET DIAGNOSTICS v_created = ROW_COUNT;
  RETURN jsonb_build_object('created_drafts', v_created,
    'drafts', coalesce((SELECT jsonb_agg(to_jsonb(d)) FROM public.spectrum_fee_drafts d
      WHERE d.status = 'draft'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.spectrum_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: regulatory read door.
BEGIN
  RETURN jsonb_build_object(
    'spectrum_licences', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_to)
      FROM public.spectrum_licences x), '[]'::jsonb),
    'station_licences', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_to)
      FROM public.station_licences x), '[]'::jsonb),
    'emission_assessments', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.next_due)
      FROM public.emission_assessments x), '[]'::jsonb),
    'fee_drafts', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.spectrum_fee_drafts x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'sites_with_valid_licence', (SELECT count(DISTINCT site_id) FROM public.station_licences
        WHERE state = 'active' AND valid_to >= current_date),
      'licences_expiring_90d', (SELECT count(*) FROM public.spectrum_licences
        WHERE state = 'active' AND valid_to BETWEEN current_date AND current_date + 90),
      'fees_due', (SELECT coalesce(sum(fee),0) FROM public.spectrum_licences
        WHERE state = 'active' AND fee_due IS NOT NULL AND fee_due <= current_date + 90)));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['spectrum_licences','station_licences','emission_assessments','spectrum_fee_drafts'] LOOP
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
  ('regulatory.spectrum','regulatory','object',
   '{"enabled":false,"gate_mode":"warn","lead_days":[180,90,30],"roles":["RF_ENG","REGULATORY","FIN_OFFICER"]}'::jsonb,
   NULL,'/settings/regulatory/spectrum',
   'Spectrum and station licences, emission compliance, On-Air gate mode and expiry lead days.',
   '202612312307 FEAT-08',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"regulatory/spectrum","label_en":"Spectrum licences","label_ar":"تراخيص الطيف","order":42}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['spectrum_licence_save(jsonb,text)','station_licence_save(jsonb,text)','emission_assessment_save(jsonb,text)','spectrum_check(uuid)','spectrum_on_air_gate(jsonb,text)','spectrum_expiry_radar(int)','spectrum_fee_drafts_create(int,text)','spectrum_dashboard_json()'] LOOP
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
