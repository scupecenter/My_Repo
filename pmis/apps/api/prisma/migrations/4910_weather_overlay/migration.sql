-- 2770_weather_overlay (contract 0.15.2770, N-136): the weather forecast per site on the Site Map and the Daily Plan. Free sources only, off by default.
-- Mirror: db/sql/2770_weather_overlay.sql (kept identical).
--
-- Why: weather is a cause of tasks not finishing and of a plan being postponed. The forecast of a site sits beside the site, so the planner sees it where the decision is made.
-- The setting weather.config = {enabled, provider, days, refresh_minutes, rain_mm, wind_kmh, heat_c}; enabled is false until an admin turns it on (Settings > Screens > Weather).
-- The forecast of a site is public data keyed by its coordinates; it is cached in one new table (site_weather, one row per site) so the free sources are called rarely.
-- Adds one table (RLS on with one policy for pmis_definer only, no direct grant to pmis_app: only the definer functions below read and write it) and functions. No permission key, role or grant on existing data.
--   1. weather_config_json(): the setting, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_weather_config(config, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `weather_config_update`.
--   3. weather_due_json(limit): worker door. Active sites with coordinates whose cache is missing or older than refresh_minutes (empty while off). Also drops cache rows of sites that no longer exist.
--   4. weather_store(site, provider, lat, lon, forecast): worker door. Upserts the cache row of one site.
--   5. weather_forecast_json(sites): the cached rows of the given sites (the API passes only sites the caller can see) with the config; no rows while off.

CREATE TABLE IF NOT EXISTS site_weather (
  site_id uuid PRIMARY KEY,
  provider text NOT NULL CHECK (provider IN ('open_meteo', 'met_no')),
  latitude numeric(9, 6) NOT NULL,
  longitude numeric(9, 6) NOT NULL,
  forecast jsonb NOT NULL CHECK (jsonb_typeof(forecast) = 'array' AND jsonb_array_length(forecast) <= 16),
  fetched_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON site_weather FROM PUBLIC;
-- Deny by default: RLS is on and the only policy is for pmis_definer (the owner of the functions below). Every other role, pmis_app included, sees no row.
ALTER TABLE site_weather ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_weather_definer ON site_weather;
CREATE POLICY site_weather_definer ON site_weather FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION weather_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled": false, "provider": "open_meteo", "days": 3, "refresh_minutes": 180, "rain_mm": 10, "wind_kmh": 40, "heat_c": 42}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'weather.config';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_weather_config(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('weather.config', '{}'::jsonb, 'N-136: the weather overlay (on/off, free source, forecast days, refresh interval, alert thresholds). Off by default.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'weather.config' FOR UPDATE;
  cur := public.weather_config_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
    IF (p_config ->> 'provider') IS NULL OR (p_config ->> 'provider') NOT IN ('open_meteo', 'met_no') THEN errs := errs || public.reg_err_item('/provider', 'invalid', 'open_meteo or met_no.'); END IF;
    FOREACH k IN ARRAY ARRAY['days', 'refresh_minutes', 'rain_mm', 'wind_kmh', 'heat_c'] LOOP
      IF jsonb_typeof(p_config -> k) IS DISTINCT FROM 'number' OR (p_config ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF k = 'days' AND (p_config ->> k)::int NOT BETWEEN 1 AND 7 THEN errs := errs || public.reg_err_item('/days', 'invalid', '1 to 7 days.');
      ELSIF k = 'refresh_minutes' AND (p_config ->> k)::int NOT BETWEEN 60 AND 1440 THEN errs := errs || public.reg_err_item('/refresh_minutes', 'invalid', '60 to 1440 minutes.');
      ELSIF k = 'rain_mm' AND (p_config ->> k)::int NOT BETWEEN 1 AND 500 THEN errs := errs || public.reg_err_item('/rain_mm', 'invalid', '1 to 500 mm.');
      ELSIF k = 'wind_kmh' AND (p_config ->> k)::int NOT BETWEEN 10 AND 300 THEN errs := errs || public.reg_err_item('/wind_kmh', 'invalid', '10 to 300 km/h.');
      ELSIF k = 'heat_c' AND (p_config ->> k)::int NOT BETWEEN 20 AND 60 THEN errs := errs || public.reg_err_item('/heat_c', 'invalid', '20 to 60 degrees C.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  clean := jsonb_build_object('enabled', (p_config ->> 'enabled')::boolean, 'provider', p_config ->> 'provider', 'days', (p_config ->> 'days')::int,
    'refresh_minutes', (p_config ->> 'refresh_minutes')::int, 'rain_mm', (p_config ->> 'rain_mm')::int, 'wind_kmh', (p_config ->> 'wind_kmh')::int, 'heat_c', (p_config ->> 'heat_c')::int);
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'weather.config';
  after := public.weather_config_json();
  PERFORM public.log_audit_write('weather_config_update', 'setting', 'weather.config', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION weather_due_json(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json(); r jsonb;
BEGIN
  IF NOT (c ->> 'enabled')::boolean THEN RETURN jsonb_build_object('config', c, 'sites', '[]'::jsonb); END IF;
  DELETE FROM public.site_weather w WHERE NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = w.site_id);
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO r FROM (
    SELECT jsonb_build_object('site_id', s.id, 'latitude', s.latitude::float8, 'longitude', s.longitude::float8) AS x
      FROM public.sites s LEFT JOIN public.site_weather w ON w.site_id = s.id
     WHERE s.is_active AND s.overall_status IN ('not_started', 'in_progress', 'on_hold')
       AND s.latitude BETWEEN -90 AND 90 AND s.longitude BETWEEN -180 AND 180
       AND (w.site_id IS NULL OR w.provider <> c ->> 'provider' OR w.fetched_at < now() - make_interval(mins => (c ->> 'refresh_minutes')::int)
            OR w.latitude <> round(s.latitude::numeric, 6) OR w.longitude <> round(s.longitude::numeric, 6)
            OR jsonb_array_length(w.forecast) < (c ->> 'days')::int)
     ORDER BY w.fetched_at NULLS FIRST LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) q;
  RETURN jsonb_build_object('config', c, 'sites', r);
END
$$;

CREATE OR REPLACE FUNCTION weather_store(p_site uuid, p_provider text, p_lat numeric, p_lon numeric, p_forecast jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_provider NOT IN ('open_meteo', 'met_no') OR p_forecast IS NULL OR jsonb_typeof(p_forecast) <> 'array' OR jsonb_array_length(p_forecast) > 16 THEN
    RAISE EXCEPTION 'weather_store: invalid input' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN RETURN; END IF;
  INSERT INTO public.site_weather (site_id, provider, latitude, longitude, forecast, fetched_at) VALUES (p_site, p_provider, round(p_lat, 6), round(p_lon, 6), p_forecast, now())
  ON CONFLICT (site_id) DO UPDATE SET provider = excluded.provider, latitude = excluded.latitude, longitude = excluded.longitude, forecast = excluded.forecast, fetched_at = excluded.fetched_at;
END
$$;

CREATE OR REPLACE FUNCTION weather_forecast_json(p_sites uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json(); r jsonb := '[]'::jsonb;
BEGIN
  IF (c ->> 'enabled')::boolean AND p_sites IS NOT NULL AND cardinality(p_sites) > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', w.site_id, 'provider', w.provider, 'fetched_at', w.fetched_at, 'days', w.forecast) ORDER BY w.site_id), '[]'::jsonb)
      INTO r FROM public.site_weather w WHERE w.site_id = ANY (p_sites[1:2000]) AND w.provider = c ->> 'provider';
  END IF;
  RETURN jsonb_build_object('enabled', (c ->> 'enabled')::boolean, 'provider', c ->> 'provider', 'days', (c ->> 'days')::int,
    'thresholds', jsonb_build_object('rain_mm', (c ->> 'rain_mm')::int, 'wind_kmh', (c ->> 'wind_kmh')::int, 'heat_c', (c ->> 'heat_c')::int), 'sites', r);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_config_json()', 'admin_save_weather_config(jsonb,text,integer)', 'weather_due_json(integer)', 'weather_store(uuid,text,numeric,numeric,jsonb)', 'weather_forecast_json(uuid[])'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
  GRANT SELECT, INSERT, UPDATE, DELETE ON site_weather TO pmis_definer;
END $$;

-- The reset role deletes site_weather with the sites part (the privilege check of data_reset_core refuses the plan without it).
GRANT SELECT, DELETE ON public.site_weather TO pmis_reset_owner;

-- Data reset coverage (0152): site_weather is only a cache of the forecast of a site, so it goes with the sites part (DELETE).
-- data_reset_plan() and the delete order of data_reset_core are patched in place (0361/0621 patterns), never redefined. Idempotent.
DO $$
DECLARE def text;
  anchor text := '(''site_snapshots'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_weather''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor site_snapshots was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('site_weather' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''site_weather'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;
