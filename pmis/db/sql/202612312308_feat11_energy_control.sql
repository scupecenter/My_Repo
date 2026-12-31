-- 202612312308_feat11_energy_control (FEAT-11): energy and fuel control
-- per site. Sources, fuel deliveries matched against tank level rise and
-- generator running hours, tariffs, utility bills matched against the
-- tariff, battery tests. A delivery whose level rise is worth less than
-- received opens one anomaly; a double bill is flagged and disputed; a
-- bill outside tolerance becomes a dispute; low level forecast creates
-- one delivery trip for the car dispatcher; a weak battery opens a work
-- order candidate and a renewal candidate; the ESG period equals the sum
-- of the readings. Settings energy.control OFF by default.
-- Depends FEAT-03; reuses asset_meter_readings / om_telemetry_readings
-- when present (guarded), never requires them.
-- Mirror: apps/api/prisma/migrations/202612312308_feat11_energy_control/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.energy_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, asset_id uuid,
  kind text NOT NULL CHECK (kind IN ('grid','generator','solar','battery','tank','hybrid')),
  capacity numeric, capacity_unit text, meter_no text, model text,
  level_pct numeric CHECK (level_pct IS NULL OR (level_pct >= 0 AND level_pct <= 100)),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS energy_sources_site ON public.energy_sources (site_id, kind);
CREATE TABLE IF NOT EXISTS public.fuel_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, tank_asset_id uuid, tank_source_id uuid REFERENCES public.energy_sources(id),
  litres_ordered numeric, litres_received numeric NOT NULL,
  level_before_pct numeric, level_after_pct numeric, tank_capacity_litres numeric,
  level_rise_litres numeric, supplier_id uuid, photo_file_id uuid,
  latitude numeric, longitude numeric, invoice_id uuid,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.energy_tariffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, kind text NOT NULL DEFAULT 'grid',
  price_per_kwh numeric NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  valid_from date NOT NULL DEFAULT current_date, valid_to date,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.utility_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, meter_no text NOT NULL,
  period_start date NOT NULL, period_end date NOT NULL,
  kwh numeric NOT NULL, amount numeric NOT NULL, currency text NOT NULL DEFAULT 'LYD',
  tariff_id uuid REFERENCES public.energy_tariffs(id), invoice_id uuid,
  state text NOT NULL DEFAULT 'received'
    CHECK (state IN ('received','matched','disputed','paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start));
CREATE INDEX IF NOT EXISTS utility_bills_site_period
  ON public.utility_bills (site_id, meter_no, period_start, period_end);
CREATE TABLE IF NOT EXISTS public.battery_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid, site_id uuid, tested_at date NOT NULL DEFAULT current_date,
  discharge_hours numeric, capacity_pct numeric,
  result text NOT NULL DEFAULT 'ok' CHECK (result IN ('ok','weak','failed')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.energy_anomalies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid, kind text NOT NULL
    CHECK (kind IN ('fuel_short_delivery','fuel_consumption','double_bill',
                    'bill_outside_tolerance','weak_battery')),
  ref_id uuid, expected numeric, actual numeric, difference numeric,
  detail text, status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz);
CREATE UNIQUE INDEX IF NOT EXISTS energy_anomalies_one_open
  ON public.energy_anomalies (kind, ref_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS public.energy_delivery_trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL, tank_source_id uuid REFERENCES public.energy_sources(id),
  level_pct numeric, forecast_empty_date date,
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','dispatched','delivered','cancelled')),
  dispatcher_ref text, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS energy_delivery_trips_one_open
  ON public.energy_delivery_trips (site_id, tank_source_id)
  WHERE status IN ('requested','dispatched');
CREATE TABLE IF NOT EXISTS public.energy_renewal_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid, asset_id uuid, kind text NOT NULL DEFAULT 'battery',
  reason text NOT NULL, work_order_ref text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','closed')),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS energy_renewal_one_open
  ON public.energy_renewal_candidates (asset_id, kind) WHERE status = 'open';

CREATE OR REPLACE FUNCTION public.energy_source_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: power engineer / O&M door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.energy_sources (id, site_id, asset_id, kind, capacity,
      capacity_unit, meter_no, model, level_pct, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    (p ->> 'site_id')::uuid, nullif(p ->> 'asset_id','')::uuid, p ->> 'kind',
    nullif(p ->> 'capacity','')::numeric, p ->> 'capacity_unit', p ->> 'meter_no',
    p ->> 'model', nullif(p ->> 'level_pct','')::numeric, coalesce(p ->> 'state','active'))
  ON CONFLICT (id) DO UPDATE SET site_id = EXCLUDED.site_id, asset_id = EXCLUDED.asset_id,
    kind = EXCLUDED.kind, capacity = EXCLUDED.capacity,
    capacity_unit = EXCLUDED.capacity_unit, meter_no = EXCLUDED.meter_no,
    model = EXCLUDED.model, level_pct = EXCLUDED.level_pct, state = EXCLUDED.state,
    updated_at = now()
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.energy_sources x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.energy_tariff_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance / power door, audited.
DECLARE v_id uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.energy_tariffs (id, name, kind, price_per_kwh, currency, valid_from, valid_to)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()), p ->> 'name',
    coalesce(p ->> 'kind','grid'), (p ->> 'price_per_kwh')::numeric,
    coalesce(p ->> 'currency','LYD'),
    coalesce(nullif(p ->> 'valid_from','')::date, current_date),
    nullif(p ->> 'valid_to','')::date)
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind,
    price_per_kwh = EXCLUDED.price_per_kwh, currency = EXCLUDED.currency,
    valid_from = EXCLUDED.valid_from, valid_to = EXCLUDED.valid_to
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(x) FROM public.energy_tariffs x WHERE x.id = v_id);
END $$;

-- Delivery matching: level rise worth less than received (beyond the
-- tolerance) opens one anomaly; generator hours x consumption per hour
-- is the expected burn and a level drop far from it is an anomaly too.
CREATE OR REPLACE FUNCTION public.fuel_delivery_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: O&M mobile delivery door (photo + location), audited.
DECLARE
  v_id uuid; v_rise numeric; v_received numeric := (p ->> 'litres_received')::numeric;
  v_tol numeric := coalesce(nullif(p ->> 'tolerance_pct','')::numeric, 5);
  v_anomaly uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p ? 'level_before_pct' AND p ? 'level_after_pct' AND p ? 'tank_capacity_litres' THEN
    v_rise := ((p ->> 'level_after_pct')::numeric - (p ->> 'level_before_pct')::numeric)
      / 100 * (p ->> 'tank_capacity_litres')::numeric;
  END IF;
  INSERT INTO public.fuel_deliveries (id, site_id, tank_asset_id, tank_source_id,
      litres_ordered, litres_received, level_before_pct, level_after_pct,
      tank_capacity_litres, level_rise_litres, supplier_id, photo_file_id,
      latitude, longitude, invoice_id, delivered_at)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    (p ->> 'site_id')::uuid, nullif(p ->> 'tank_asset_id','')::uuid,
    nullif(p ->> 'tank_source_id','')::uuid, nullif(p ->> 'litres_ordered','')::numeric,
    v_received, nullif(p ->> 'level_before_pct','')::numeric,
    nullif(p ->> 'level_after_pct','')::numeric,
    nullif(p ->> 'tank_capacity_litres','')::numeric, v_rise,
    nullif(p ->> 'supplier_id','')::uuid, nullif(p ->> 'photo_file_id','')::uuid,
    nullif(p ->> 'latitude','')::numeric, nullif(p ->> 'longitude','')::numeric,
    nullif(p ->> 'invoice_id','')::uuid,
    coalesce(nullif(p ->> 'delivered_at','')::timestamptz, now()))
  ON CONFLICT (id) DO UPDATE SET litres_received = EXCLUDED.litres_received,
    level_before_pct = EXCLUDED.level_before_pct, level_after_pct = EXCLUDED.level_after_pct,
    level_rise_litres = EXCLUDED.level_rise_litres, invoice_id = EXCLUDED.invoice_id
  RETURNING id INTO v_id;
  IF v_rise IS NOT NULL AND v_received > 0
     AND v_rise < v_received * (1 - v_tol / 100) THEN
    INSERT INTO public.energy_anomalies (site_id, kind, ref_id, expected, actual,
        difference, detail)
    VALUES ((p ->> 'site_id')::uuid, 'fuel_short_delivery', v_id, v_received, v_rise,
      v_received - v_rise,
      'level rise worth less than litres received beyond tolerance')
    ON CONFLICT (kind, ref_id) WHERE status = 'open' DO NOTHING
    RETURNING id INTO v_anomaly;
  END IF;
  IF p ? 'generator_hours' AND p ? 'litres_per_hour' AND p ? 'level_drop_litres' THEN
    IF abs((p ->> 'level_drop_litres')::numeric
         - (p ->> 'generator_hours')::numeric * (p ->> 'litres_per_hour')::numeric)
       > (p ->> 'generator_hours')::numeric * (p ->> 'litres_per_hour')::numeric * v_tol / 100 THEN
      INSERT INTO public.energy_anomalies (site_id, kind, ref_id, expected, actual, detail)
      VALUES ((p ->> 'site_id')::uuid, 'fuel_consumption', v_id,
        (p ->> 'generator_hours')::numeric * (p ->> 'litres_per_hour')::numeric,
        (p ->> 'level_drop_litres')::numeric,
        'tank drop does not match generator running hours')
      ON CONFLICT (kind, ref_id) WHERE status = 'open' DO NOTHING;
    END IF;
  END IF;
  IF nullif(p ->> 'tank_source_id','') IS NOT NULL AND p ? 'level_after_pct' THEN
    UPDATE public.energy_sources SET level_pct = (p ->> 'level_after_pct')::numeric,
      updated_at = now() WHERE id = (p ->> 'tank_source_id')::uuid;
  END IF;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('anomaly_id', v_anomaly)
    FROM public.fuel_deliveries x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.utility_bill_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: finance door; double bill flagged, outside tolerance disputed.
DECLARE
  v_id uuid; v_double int; v_expected numeric;
  v_tol numeric := coalesce(nullif(p ->> 'tolerance_pct','')::numeric, 10);
  v_state text := 'received';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT count(*) INTO v_double FROM public.utility_bills
   WHERE site_id = (p ->> 'site_id')::uuid AND meter_no = p ->> 'meter_no'
     AND period_start = (p ->> 'period_start')::date
     AND period_end = (p ->> 'period_end')::date
     AND (nullif(p ->> 'id','') IS NULL OR id <> (p ->> 'id')::uuid);
  IF nullif(p ->> 'tariff_id','') IS NOT NULL THEN
    SELECT price_per_kwh * (p ->> 'kwh')::numeric INTO v_expected
      FROM public.energy_tariffs WHERE id = (p ->> 'tariff_id')::uuid;
  END IF;
  IF v_double > 0 THEN v_state := 'disputed';
  ELSIF v_expected IS NOT NULL AND v_expected > 0
     AND abs((p ->> 'amount')::numeric - v_expected) > v_expected * v_tol / 100 THEN
    v_state := 'disputed';
  ELSIF v_expected IS NOT NULL THEN v_state := 'matched';
  END IF;
  INSERT INTO public.utility_bills (id, site_id, meter_no, period_start, period_end,
      kwh, amount, currency, tariff_id, invoice_id, state)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    (p ->> 'site_id')::uuid, p ->> 'meter_no', (p ->> 'period_start')::date,
    (p ->> 'period_end')::date, (p ->> 'kwh')::numeric, (p ->> 'amount')::numeric,
    coalesce(p ->> 'currency','LYD'), nullif(p ->> 'tariff_id','')::uuid,
    nullif(p ->> 'invoice_id','')::uuid, v_state)
  ON CONFLICT (id) DO UPDATE SET kwh = EXCLUDED.kwh, amount = EXCLUDED.amount,
    tariff_id = EXCLUDED.tariff_id, invoice_id = EXCLUDED.invoice_id, state = EXCLUDED.state
  RETURNING id INTO v_id;
  IF v_double > 0 THEN
    INSERT INTO public.energy_anomalies (site_id, kind, ref_id, detail)
    VALUES ((p ->> 'site_id')::uuid, 'double_bill', v_id,
      'same site, meter and period already billed')
    ON CONFLICT (kind, ref_id) WHERE status = 'open' DO NOTHING;
  ELSIF v_state = 'disputed' THEN
    INSERT INTO public.energy_anomalies (site_id, kind, ref_id, expected, actual, detail)
    VALUES ((p ->> 'site_id')::uuid, 'bill_outside_tolerance', v_id, v_expected,
      (p ->> 'amount')::numeric, 'bill amount outside tariff tolerance')
    ON CONFLICT (kind, ref_id) WHERE status = 'open' DO NOTHING;
  END IF;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('double_bill', v_double > 0,
      'expected_amount', v_expected) FROM public.utility_bills x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.battery_test_save(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: power engineer door; weak battery opens work order +
  -- renewal candidate.
DECLARE
  v_id uuid; v_min numeric := coalesce(nullif(p ->> 'min_capacity_pct','')::numeric, 70);
  v_weak boolean := coalesce(nullif(p ->> 'capacity_pct','')::numeric, 100) < v_min;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.battery_tests (id, asset_id, site_id, tested_at, discharge_hours,
      capacity_pct, result)
  VALUES (coalesce(nullif(p ->> 'id','')::uuid, gen_random_uuid()),
    nullif(p ->> 'asset_id','')::uuid, nullif(p ->> 'site_id','')::uuid,
    coalesce(nullif(p ->> 'tested_at','')::date, current_date),
    nullif(p ->> 'discharge_hours','')::numeric,
    nullif(p ->> 'capacity_pct','')::numeric,
    CASE WHEN v_weak THEN 'weak' ELSE coalesce(p ->> 'result','ok') END)
  ON CONFLICT (id) DO UPDATE SET discharge_hours = EXCLUDED.discharge_hours,
    capacity_pct = EXCLUDED.capacity_pct, result = EXCLUDED.result
  RETURNING id INTO v_id;
  IF v_weak THEN
    INSERT INTO public.energy_anomalies (site_id, kind, ref_id, expected, actual, detail)
    VALUES (nullif(p ->> 'site_id','')::uuid, 'weak_battery', v_id, v_min,
      nullif(p ->> 'capacity_pct','')::numeric, 'battery capacity below minimum')
    ON CONFLICT (kind, ref_id) WHERE status = 'open' DO NOTHING;
    INSERT INTO public.energy_renewal_candidates (site_id, asset_id, kind, reason,
        work_order_ref)
    VALUES (nullif(p ->> 'site_id','')::uuid, nullif(p ->> 'asset_id','')::uuid,
      'battery', 'weak battery test: capacity below minimum',
      'WO-BATTERY-' || to_char(now(),'YYYYMMDD'))
    ON CONFLICT (asset_id, kind) WHERE status = 'open' DO NOTHING;
  END IF;
  RETURN (SELECT to_jsonb(x) || jsonb_build_object('weak', v_weak)
    FROM public.battery_tests x WHERE x.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.energy_low_level_forecast(p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: O&M door; one open delivery trip per tank for the
  -- car dispatcher.
DECLARE
  v_low numeric := coalesce(nullif(p ->> 'low_level_pct','')::numeric, 25);
  v_created int := 0; r record;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  FOR r IN SELECT id, site_id, level_pct FROM public.energy_sources
            WHERE kind = 'tank' AND state = 'active'
              AND level_pct IS NOT NULL AND level_pct <= v_low
  LOOP
    INSERT INTO public.energy_delivery_trips (site_id, tank_source_id, level_pct,
        forecast_empty_date, dispatcher_ref)
    VALUES (r.site_id, r.id, r.level_pct,
      current_date + greatest(1, round(r.level_pct / 5)::int),
      'FUEL-TRIP-' || to_char(now(),'YYYYMMDD'))
    ON CONFLICT (site_id, tank_source_id)
      WHERE status IN ('requested','dispatched') DO NOTHING;
    IF FOUND THEN v_created := v_created + 1; END IF;
  END LOOP;
  RETURN jsonb_build_object('created_trips', v_created,
    'trips', coalesce((SELECT jsonb_agg(to_jsonb(t)) FROM public.energy_delivery_trips t
      WHERE t.status IN ('requested','dispatched')), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.energy_summary(p_site uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: energy read door.
DECLARE v_litres numeric; v_rise numeric; v_kwh numeric; v_cost numeric;
BEGIN
  SELECT coalesce(sum(litres_received),0), coalesce(sum(level_rise_litres),0)
    INTO v_litres, v_rise FROM public.fuel_deliveries
   WHERE (p_site IS NULL OR site_id = p_site)
     AND (p_from IS NULL OR delivered_at >= p_from)
     AND (p_to IS NULL OR delivered_at < p_to + 1);
  SELECT coalesce(sum(kwh),0), coalesce(sum(amount),0) INTO v_kwh, v_cost
    FROM public.utility_bills
   WHERE (p_site IS NULL OR site_id = p_site)
     AND (p_from IS NULL OR period_start >= p_from)
     AND (p_to IS NULL OR period_end <= p_to);
  RETURN jsonb_build_object('site_id', p_site, 'diesel_litres', v_litres,
    'level_rise_litres', v_rise, 'grid_kwh', v_kwh, 'energy_cost', v_cost,
    'litres_per_kwh', CASE WHEN v_kwh > 0 THEN round(v_litres / v_kwh, 4) END,
    'fuel_loss_pct', CASE WHEN v_litres > 0 AND v_rise > 0
      THEN round(100 * (v_litres - v_rise) / v_litres, 2) END,
    'co2e_kg', round(v_litres * 2.68 + v_kwh * 0.7, 1),
    'open_anomalies', (SELECT count(*) FROM public.energy_anomalies
      WHERE status = 'open' AND (p_site IS NULL OR site_id = p_site)));
END $$;

-- ESG period equals the sum of the readings: diesel from deliveries,
-- grid kWh from bills, solar kWh from meter readings when that register
-- is present on the installation.
CREATE OR REPLACE FUNCTION public.energy_esg_period(p_site uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: ESG read door.
DECLARE v_diesel numeric; v_grid numeric; v_solar numeric := 0;
BEGIN
  SELECT coalesce(sum(litres_received),0) INTO v_diesel FROM public.fuel_deliveries
   WHERE site_id = p_site AND delivered_at >= p_from AND delivered_at < p_to + 1;
  SELECT coalesce(sum(kwh),0) INTO v_grid FROM public.utility_bills
   WHERE site_id = p_site AND period_start >= p_from AND period_end <= p_to;
  IF to_regclass('public.asset_meter_readings') IS NOT NULL
     AND (SELECT count(*) FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'asset_meter_readings'
             AND column_name IN ('site_id','reading_value','reading_kind','read_at')) = 4 THEN
    EXECUTE 'SELECT coalesce(sum(reading_value),0) FROM public.asset_meter_readings
              WHERE site_id = $1 AND reading_kind = ''solar_kwh''
                AND read_at >= $2 AND read_at < $3 + 1'
      INTO v_solar USING p_site, p_from, p_to;
  END IF;
  RETURN jsonb_build_object('site_id', p_site, 'period_start', p_from, 'period_end', p_to,
    'diesel_litres', v_diesel, 'grid_kwh', v_grid, 'solar_kwh', v_solar,
    'co2e_kg', round(v_diesel * 2.68 + v_grid * 0.7, 1),
    'source', 'sum of deliveries, bills and meter readings');
END $$;

CREATE OR REPLACE FUNCTION public.energy_dashboard_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: energy read door.
BEGIN
  RETURN jsonb_build_object(
    'sources', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.energy_sources x
      WHERE x.state = 'active'), '[]'::jsonb),
    'deliveries', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.delivered_at DESC)
      FROM (SELECT * FROM public.fuel_deliveries ORDER BY delivered_at DESC LIMIT 100) x), '[]'::jsonb),
    'bills', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.period_start DESC)
      FROM (SELECT * FROM public.utility_bills ORDER BY period_start DESC LIMIT 100) x), '[]'::jsonb),
    'tariffs', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.energy_tariffs x), '[]'::jsonb),
    'battery_tests', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.tested_at DESC)
      FROM (SELECT * FROM public.battery_tests ORDER BY tested_at DESC LIMIT 100) x), '[]'::jsonb),
    'anomalies', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.energy_anomalies x
      WHERE x.status = 'open'), '[]'::jsonb),
    'trips', coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM public.energy_delivery_trips x
      WHERE x.status IN ('requested','dispatched')), '[]'::jsonb),
    'renewal_candidates', coalesce((SELECT jsonb_agg(to_jsonb(x))
      FROM public.energy_renewal_candidates x WHERE x.status = 'open'), '[]'::jsonb),
    'summary', public.energy_summary(NULL, NULL, NULL));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['energy_sources','fuel_deliveries','energy_tariffs','utility_bills','battery_tests','energy_anomalies','energy_delivery_trips','energy_renewal_candidates'] LOOP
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
  ('energy.control','energy','object',
   '{"enabled":false,"delivery_tolerance_pct":5,"bill_tolerance_pct":10,"low_level_pct":25,"battery_min_capacity_pct":70,"consumption_litres_per_hour":{},"tariffs":[],"co2":{"diesel_kg_per_litre":2.68,"grid_kg_per_kwh":0.7},"roles":["POWER_ENG","OM","FIN_OFFICER"]}'::jsonb,
   NULL,'/settings/energy/control',
   'Energy and fuel control: tolerances, tariffs, low level, consumption per generator model.',
   '202612312308 FEAT-11',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"energy/control","label_en":"Energy control","label_ar":"التحكم في الطاقة","order":43}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/assets","en":"Assets","ar":"الأصول"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['energy_source_save(jsonb,text)','energy_tariff_save(jsonb,text)','fuel_delivery_save(jsonb,text)','utility_bill_save(jsonb,text)','battery_test_save(jsonb,text)','energy_low_level_forecast(jsonb,text)','energy_summary(uuid,date,date)','energy_esg_period(uuid,date,date)','energy_dashboard_json()'] LOOP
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
