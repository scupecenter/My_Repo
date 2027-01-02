-- 202701021255_weather_audit_completion (package 12 Weather, FINAL-AUDIT-60):
--   * central catalogue tab 7 (location_data) in settings_registry
--     (Arabic/English, OFF by default, web/report/mobile consumers);
--   * admin custom field_mapping + conflict_policy stored in weather.config,
--     validated at the save door and inside the Test fingerprint, so any
--     mapping/policy edit re-locks activation exactly like a provider edit;
--   * the ONE automation_event_outbox is the delivery log / DLQ:
--     weather_delivery_record writes done/dead with the dedupe key
--     weather:<site>:<provider>:<day>, a manual-policy provider conflict
--     lands pending for an admin, and the complete delete removes the
--     weather outbox rows with the cache and the recorded test.
--   * no secret exists, zero env, pinned official hosts unchanged,
--     site_weather FORCE RLS re-asserted. Additive, SAFE TO REPEAT.
-- Mirror: apps/api/prisma/migrations/202701021255_weather_audit_completion/migration.sql
-- (byte-identical).

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
    VALUES ('integrations.weather', 'integrations', 'object',
      '{"enabled": false, "tab": 7}'::jsonb, 'admin_delete_weather_config',
      '/settings/weather',
      'Weather (Open-Meteo / MET Norway) (package 12), central catalogue tab 7 location_data. Off by default; no secret, never env; pinned official hosts; Test fingerprint before activation; custom field mapping and conflict policy; full delete from the same screen.',
      'weather audit completion (9999895)', now())
    ON CONFLICT (key) DO NOTHING;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'editor') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET editor = coalesce(editor, '{}'::jsonb) || jsonb_build_object(
                 'tab', 7, 'tab_key', 'location_data',
                 'section', 'integrations/location_data',
                 'label_en', 'Weather (Open-Meteo / MET Norway)', 'label_ar', 'الطقس')
         WHERE key = 'integrations.weather'$q$;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'settings_registry'
                  AND column_name = 'consumers') THEN
      EXECUTE $q$
        UPDATE public.settings_registry
           SET consumers = jsonb_build_array(
                 jsonb_build_object('surface', 'web', 'route', '/settings/weather'),
                 jsonb_build_object('surface', 'report', 'route', '/reports'),
                 jsonb_build_object('surface', 'mobile', 'route', 'weather'))
         WHERE key = 'integrations.weather'
           AND (consumers IS NULL OR consumers = '[]'::jsonb)$q$;
    END IF;
  END IF;
END $$;

-- Fingerprint now covers mapping + conflict policy (byte-identical to
-- weatherFingerprint in weather-activation.ts).
CREATE OR REPLACE FUNCTION public.weather_config_fingerprint(p_config jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',
    coalesce(p_config ->> 'provider', ''), coalesce(p_config ->> 'days', ''),
    coalesce(p_config ->> 'refresh_minutes', ''), coalesce(p_config ->> 'rain_mm', ''),
    coalesce(p_config ->> 'wind_kmh', ''), coalesce(p_config ->> 'heat_c', ''),
    coalesce((p_config -> 'field_mapping')::text, '{}'),
    coalesce(p_config ->> 'conflict_policy', 'keep_last_good')), 'UTF8')), 'hex')
$$;

CREATE OR REPLACE FUNCTION public.weather_config_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled": false, "provider": "open_meteo", "days": 3, "refresh_minutes": 180, "rain_mm": 10, "wind_kmh": 40, "heat_c": 42, "field_mapping": {}, "conflict_policy": "keep_last_good"}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'weather.config';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

-- Delivery log / DLQ door on the one outbox (worker context only).
CREATE OR REPLACE FUNCTION public.weather_delivery_record(
  p_dedupe text, p_site uuid, p_provider text, p_status text,
  p_attempts integer, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_status NOT IN ('done', 'dead', 'pending')
     OR p_provider NOT IN ('open_meteo', 'met_no')
     OR coalesce(p_dedupe, '') !~ '^weather:[0-9a-f-]{36}:(open_meteo|met_no):[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'weather_delivery_record: invalid input' USING ERRCODE = '22023';
  END IF;
  IF to_regclass('public.automation_event_outbox') IS NULL THEN
    RETURN jsonb_build_object('recorded', false);
  END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, status, attempts, available_at,
     last_error, processed_at, updated_at)
  VALUES (p_dedupe, 'weather', 'weather_delivery',
    jsonb_build_object('site_id', p_site, 'provider', p_provider),
    p_status, greatest(coalesce(p_attempts, 0), 0), now(), left(p_error, 500),
    CASE WHEN p_status IN ('done', 'dead') THEN now() END, now())
  ON CONFLICT (dedupe_key) DO UPDATE
    SET status = EXCLUDED.status, attempts = EXCLUDED.attempts,
        last_error = EXCLUDED.last_error, processed_at = EXCLUDED.processed_at,
        updated_at = now();
  RETURN jsonb_build_object('recorded', true, 'dedupe_key', p_dedupe, 'status', p_status);
END
$$;

-- Cached provider of one site, for the refresh job's conflict decision
-- (site_weather itself has no direct grant; definer doors only).
CREATE OR REPLACE FUNCTION public.weather_existing_provider(p_site uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT provider FROM public.site_weather WHERE site_id = p_site
$$;

-- Store obeys the conflict policy: manual never overwrites the other
-- provider's row; the conflict lands pending on the one outbox.
CREATE OR REPLACE FUNCTION public.weather_store(p_site uuid, p_provider text, p_lat numeric, p_lon numeric, p_forecast jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json(); v_existing text;
BEGIN
  IF p_provider NOT IN ('open_meteo', 'met_no') OR p_forecast IS NULL OR jsonb_typeof(p_forecast) <> 'array' OR jsonb_array_length(p_forecast) > 16 THEN
    RAISE EXCEPTION 'weather_store: invalid input' USING ERRCODE = '22023';
  END IF;
  IF (c -> 'enabled') IS DISTINCT FROM 'true'::jsonb OR (c ->> 'provider') IS DISTINCT FROM p_provider THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site) THEN RETURN; END IF;
  SELECT provider INTO v_existing FROM public.site_weather WHERE site_id = p_site;
  IF coalesce(c ->> 'conflict_policy', 'keep_last_good') = 'manual'
     AND v_existing IS NOT NULL AND v_existing <> p_provider THEN
    PERFORM public.weather_delivery_record(
      'weather:' || p_site::text || ':' || p_provider || ':'
        || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
      p_site, p_provider, 'pending', 0,
      'manual conflict: cached row belongs to ' || v_existing);
    RETURN;
  END IF;
  INSERT INTO public.site_weather (site_id, provider, latitude, longitude, forecast, fetched_at) VALUES (p_site, p_provider, round(p_lat, 6), round(p_lon, 6), p_forecast, now())
  ON CONFLICT (site_id) DO UPDATE SET provider = excluded.provider, latitude = excluded.latitude, longitude = excluded.longitude, forecast = excluded.forecast, fetched_at = excluded.fetched_at;
END
$$;

-- Save door: mapping/policy validated and stored; the 999989 test gate
-- now fingerprints them too. (Body = 999989 + the two fields.)
CREATE OR REPLACE FUNCTION public.admin_save_weather_config(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb; t jsonb; m jsonb;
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
    m := coalesce(p_config -> 'field_mapping', '{}'::jsonb);
    IF jsonb_typeof(m) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each_text(m) e
                   WHERE e.key NOT IN ('date','cond','tmax','tmin','rain_mm','rain_prob','wind_kmh','gust_kmh')
                      OR e.value !~ '^[a-z][a-z0-9_]{0,60}$'
                      OR e.value ~ 'secret|token|password|api_key') THEN
      errs := errs || public.reg_err_item('/field_mapping', 'invalid', 'Local weather field to a plain target name.');
    END IF;
    IF coalesce(p_config ->> 'conflict_policy', 'keep_last_good')
       NOT IN ('provider_wins', 'keep_last_good', 'manual') THEN
      errs := errs || public.reg_err_item('/conflict_policy', 'invalid', 'provider_wins, keep_last_good or manual.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  clean := jsonb_build_object('enabled', (p_config ->> 'enabled')::boolean, 'provider', p_config ->> 'provider', 'days', (p_config ->> 'days')::int,
    'refresh_minutes', (p_config ->> 'refresh_minutes')::int, 'rain_mm', (p_config ->> 'rain_mm')::int, 'wind_kmh', (p_config ->> 'wind_kmh')::int, 'heat_c', (p_config ->> 'heat_c')::int,
    'field_mapping', coalesce(p_config -> 'field_mapping', '{}'::jsonb),
    'conflict_policy', coalesce(p_config ->> 'conflict_policy', 'keep_last_good'));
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

-- Complete delete also removes the weather delivery rows from the one outbox.
CREATE OR REPLACE FUNCTION public.admin_delete_weather_config(p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; after jsonb; v int; n bigint; o bigint := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.weather_config_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_at, updated_by)
  VALUES ('weather.config',
    '{"enabled": false, "provider": "open_meteo", "days": 3, "refresh_minutes": 180, "rain_mm": 10, "wind_kmh": 40, "heat_c": 42, "field_mapping": {}, "conflict_policy": "keep_last_good"}'::jsonb,
    'N-136: the weather overlay (on/off, free source, forecast days, refresh interval, alert thresholds). Off by default.',
    now(), public.app_actor())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = clock_timestamp(), updated_by = public.app_actor();
  DELETE FROM public.site_weather;
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.settings WHERE key = 'weather.test';
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DELETE FROM public.automation_event_outbox WHERE source = 'weather';
    GET DIAGNOSTICS o = ROW_COUNT;
  END IF;
  after := public.weather_config_json();
  PERFORM public.log_audit_write('weather_config_delete', 'setting', 'weather.config',
    cur - 'version' - 'updated_at' - 'updated_by',
    (after - 'version' - 'updated_at' - 'updated_by')
      || jsonb_build_object('cache_rows_deleted', n, 'outbox_rows_deleted', o),
    btrim(p_reason));
  RETURN after;
END
$$;

ALTER TABLE public.site_weather ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_weather FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_weather FROM PUBLIC;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['weather_config_fingerprint(jsonb)', 'weather_config_json()',
      'weather_delivery_record(text,uuid,text,text,integer,text)',
      'weather_existing_provider(uuid)',
      'admin_save_weather_config(jsonb,text,integer)',
      'admin_delete_weather_config(text,integer)',
      'weather_store(uuid,text,numeric,numeric,jsonb)'] LOOP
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
