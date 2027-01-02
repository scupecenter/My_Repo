-- 202701021256_weather_test_gate (package 12, Weather): the strict nine-point gate
-- in the database, not only in the API. Before this migration the weather
-- overlay could be enabled with no Test Connection at all, the test door
-- probed the default configuration instead of the exact one being enabled,
-- and "delete" only saved the OFF defaults while the site_weather cache and
-- any recorded test survived.
--   * weather_record_test(fingerprint, ok, reason): admin.settings door that
--     records the last Test Connection result for one exact configuration
--     fingerprint in the settings row weather.test, audited, no secret
--     (weather has none).
--   * admin_save_weather_config now refuses turning the overlay ON, or
--     changing the configuration while it is on, unless a successful test
--     for the exact fingerprint was recorded within 24 hours. Saving the
--     unchanged enabled configuration, or saving while OFF, stays allowed,
--     so a configuration enabled before this migration is not switched off.
--   * admin_delete_weather_config(reason, version): complete delete --
--     OFF defaults, the site_weather cache rows and the recorded test all
--     go, audited.
--   * weather_store refuses to write while OFF or for a provider other
--     than the configured one, so a refresh already in flight cannot
--     resurrect the cache after a complete delete, a disable or a
--     provider switch; site_weather.site_id gains its FK to sites
--     (ON DELETE CASCADE, orphans dropped first).
--   * weather_settings_guard trigger on settings: the same gate at EVERY
--     door, not only admin_save_weather_config. The generic settings
--     engine (admin_save_setting, 9640), a marketplace snapshot restore or
--     any other writer cannot enable weather.config without a fresh
--     successful test for the exact fingerprint, cannot forge
--     weather.test (only weather_record_test writes it, proved by a
--     transaction-local flag), and deleting weather.config through any
--     door cascades the complete delete (cache + recorded test).
-- Mirror: apps/api/prisma/migrations/202701021256_weather_test_gate/migration.sql
-- (byte-identical). Additive, SAFE TO REPEAT. Sorts after 2770 (the doors
-- it replaces) and before the 9998 definer patch in lexicographic order.

CREATE OR REPLACE FUNCTION public.weather_config_fingerprint(p_config jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',
    coalesce(p_config ->> 'provider', ''), coalesce(p_config ->> 'days', ''),
    coalesce(p_config ->> 'refresh_minutes', ''), coalesce(p_config ->> 'rain_mm', ''),
    coalesce(p_config ->> 'wind_kmh', ''), coalesce(p_config ->> 'heat_c', '')), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION public.weather_record_test(p_fingerprint text, p_ok boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_fingerprint, '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(public.reg_err_item('/fingerprint', 'invalid', 'The configuration fingerprint.'))));
  END IF;
  PERFORM set_config('app.weather_test_door', '1', true);
  v := jsonb_build_object('fingerprint', p_fingerprint, 'ok', coalesce(p_ok, false),
    'at', to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
  INSERT INTO public.settings (key, value, description, updated_at, updated_by)
  VALUES ('weather.test', v, 'Package 12: last weather Test Connection result for one exact configuration fingerprint.', now(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp(), updated_by = public.app_actor();
  PERFORM set_config('app.weather_test_door', '', true);
  PERFORM public.log_audit_write('weather_test_connection', 'setting', 'weather.config', NULL, v, btrim(p_reason));
  RETURN v;
END
$$;

CREATE OR REPLACE FUNCTION public.admin_save_weather_config(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb; t jsonb;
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
  -- Package 12 gate: enabling, or changing the configuration while enabled,
  -- needs a successful Test Connection for this exact fingerprint, recorded
  -- in the database within 24 hours. Any edit re-locks activation.
  IF (clean ->> 'enabled')::boolean
     AND (NOT coalesce((cur ->> 'enabled')::boolean, false)
          OR public.weather_config_fingerprint(cur) IS DISTINCT FROM public.weather_config_fingerprint(clean)) THEN
    SELECT value INTO t FROM public.settings WHERE key = 'weather.test';
    IF t IS NULL OR (t -> 'ok') IS DISTINCT FROM 'true'::jsonb
       OR (t ->> 'fingerprint') IS DISTINCT FROM public.weather_config_fingerprint(clean)
       OR coalesce((t ->> 'at')::timestamptz, '-infinity'::timestamptz) <= now() - interval '24 hours' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/enabled', 'test_connection_required',
          'Run Test Connection on this exact weather configuration and let it pass before enabling.'))));
    END IF;
  END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'weather.config';
  after := public.weather_config_json();
  PERFORM public.log_audit_write('weather_config_update', 'setting', 'weather.config', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_weather_config(p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int; n bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.weather_config_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at, updated_by)
  VALUES ('weather.config',
    '{"enabled": false, "provider": "open_meteo", "days": 3, "refresh_minutes": 180, "rain_mm": 10, "wind_kmh": 40, "heat_c": 42}'::jsonb,
    'N-136: the weather overlay (on/off, free source, forecast days, refresh interval, alert thresholds). Off by default.',
    now(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp(), updated_by = public.app_actor();
  DELETE FROM public.site_weather;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.settings WHERE key = 'weather.test';
  after := public.weather_config_json();
  PERFORM public.log_audit_write('weather_config_delete', 'setting', 'weather.config',
    cur - 'version' - 'updated_at' - 'updated_by',
    (after - 'version' - 'updated_at' - 'updated_by') || jsonb_build_object('cache_rows_deleted', n),
    btrim(p_reason));
  RETURN after;
END
$$;

-- The gate at every door (package 12 re-audit): see the header. One
-- trigger, no parallel table, register, engine or queue.
CREATE OR REPLACE FUNCTION public.weather_settings_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.key = 'weather.config' THEN
      DELETE FROM public.site_weather;
      BEGIN
        DELETE FROM public.settings WHERE key = 'weather.test';
      EXCEPTION WHEN OTHERS THEN
        -- A bulk delete that also targets weather.test removes it itself.
        NULL;
      END;
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.key = 'weather.test' THEN
    IF coalesce(current_setting('app.weather_test_door', true), '') <> '1' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/enabled', 'test_connection_required',
          'The recorded weather test is written only by Test Connection.'))));
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.key = 'weather.config'
     AND (NEW.value -> 'enabled') IS NOT DISTINCT FROM 'true'::jsonb THEN
    IF (NEW.value ->> 'provider') NOT IN ('open_meteo', 'met_no')
       OR EXISTS (SELECT 1 FROM unnest(ARRAY['days','refresh_minutes','rain_mm','wind_kmh','heat_c']) k
                  WHERE jsonb_typeof(NEW.value -> k) IS DISTINCT FROM 'number'
                     OR (NEW.value ->> k) !~ '^[0-9]+$') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/enabled', 'invalid',
          'The weather configuration fields must be whole numbers for a known provider.'))));
    END IF;
    -- Saving the unchanged enabled configuration stays allowed, exactly
    -- as in admin_save_weather_config; any change re-locks activation.
    IF TG_OP = 'UPDATE' AND (OLD.value -> 'enabled') IS NOT DISTINCT FROM 'true'::jsonb
       AND public.weather_config_fingerprint(OLD.value)
           IS NOT DISTINCT FROM public.weather_config_fingerprint(NEW.value) THEN
      RETURN NEW;
    END IF;
    SELECT value INTO t FROM public.settings WHERE key = 'weather.test';
    IF t IS NULL OR (t -> 'ok') IS DISTINCT FROM 'true'::jsonb
       OR (t ->> 'fingerprint') IS DISTINCT FROM public.weather_config_fingerprint(NEW.value)
       OR coalesce((t ->> 'at')::timestamptz, '-infinity'::timestamptz) <= now() - interval '24 hours' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(public.reg_err_item('/enabled', 'test_connection_required',
          'Run Test Connection on this exact weather configuration and let it pass before enabling.'))));
    END IF;
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS weather_settings_guard ON public.settings;
CREATE TRIGGER weather_settings_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.weather_settings_guard();

-- The cache writer obeys the live configuration (package 12 re-audit):
-- while OFF, or for any provider but the configured one, a store is a
-- no-op, so an in-flight refresh cannot undo a complete delete, a
-- disable or a provider switch. Dedupe stays one row per site (PK).
CREATE OR REPLACE FUNCTION public.weather_store(p_site uuid, p_provider text, p_lat numeric, p_lon numeric, p_forecast jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json();
BEGIN
  IF p_provider NOT IN ('open_meteo', 'met_no') OR p_forecast IS NULL OR jsonb_typeof(p_forecast) <> 'array' OR jsonb_array_length(p_forecast) > 16 THEN
    RAISE EXCEPTION 'weather_store: invalid input' USING ERRCODE = '22023';
  END IF;
  IF (c -> 'enabled') IS DISTINCT FROM 'true'::jsonb OR (c ->> 'provider') IS DISTINCT FROM p_provider THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN RETURN; END IF;
  INSERT INTO public.site_weather (site_id, provider, latitude, longitude, forecast, fetched_at) VALUES (p_site, p_provider, round(p_lat, 6), round(p_lon, 6), p_forecast, now())
  ON CONFLICT (site_id) DO UPDATE SET provider = excluded.provider, latitude = excluded.latitude, longitude = excluded.longitude, forecast = excluded.forecast, fetched_at = excluded.fetched_at;
END
$$;

-- Inbound integrity: the cache row belongs to its site. Orphans (sites
-- deleted while no FK existed) go first, then the FK cascades.
DELETE FROM public.site_weather w WHERE NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = w.site_id);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'site_weather_site_fk'
                   AND conrelid = 'public.site_weather'::regclass) THEN
    ALTER TABLE public.site_weather
      ADD CONSTRAINT site_weather_site_fk FOREIGN KEY (site_id)
      REFERENCES public.sites (id) ON DELETE CASCADE;
  END IF;
END $$;

-- FORCE RLS on the cache (9151/9565 already force it; re-asserted here so
-- the package gate is complete in one migration, idempotent).
ALTER TABLE public.site_weather FORCE ROW LEVEL SECURITY;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_config_fingerprint(jsonb)', 'weather_record_test(text,boolean,text)',
      'admin_save_weather_config(jsonb,text,integer)', 'admin_delete_weather_config(text,integer)',
      'weather_settings_guard()', 'weather_store(uuid,text,numeric,numeric,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
