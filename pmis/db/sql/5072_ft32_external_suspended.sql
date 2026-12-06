-- 5072_ft32_external_suspended (contract 0.15.5072, FT-32 App Marketplace extras): the global external kill switch.
-- Mirror: db/sql/5072_ft32_external_suspended.sql (kept byte-identical).
--
-- Setting integrations.external_suspended = {suspended, version}, default false. System Admin only, reason + If-Match, audited
-- external_suspended_update. While suspended, outbound_enabled_now() is false, the weather due/forecast doors return no rows, and the
-- OCR pending door returns no rows (the API OCR pass reads external_suspended_now() too). No new table, no new permission key.

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('integrations.external_suspended', '{"suspended": false, "version": 0}'::jsonb,
        'FT-32: global external kill switch. While true, outbound, weather and OCR gates are suspended. System Admin only. Default false.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.external_suspended_now() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (value ->> 'suspended')::boolean FROM public.settings WHERE key = 'integrations.external_suspended'), false)
$$;

CREATE OR REPLACE FUNCTION public.admin_external_suspended_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'external kill switch: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.external_suspended';
  RETURN jsonb_build_object('suspended', coalesce((cur ->> 'suspended')::boolean, false),
                            'version', coalesce((cur ->> 'version')::int, 0));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_external_suspended(p_suspended boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF public.app_actor() IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'external kill switch: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_suspended IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/suspended', 'required', 'true or false.')))); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('integrations.external_suspended', '{"suspended": false, "version": 0}'::jsonb,
          'FT-32: global external kill switch. While true, outbound, weather and OCR gates are suspended. System Admin only. Default false.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'integrations.external_suspended' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.external_suspended';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := jsonb_build_object('suspended', coalesce((cur ->> 'suspended')::boolean, false));
  UPDATE public.settings
     SET value = jsonb_build_object('suspended', p_suspended, 'version', v + 1),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'integrations.external_suspended';
  PERFORM public.log_audit_write('external_suspended_update', 'setting', 'integrations.external_suspended', before,
    jsonb_build_object('suspended', p_suspended), btrim(p_reason));
  RETURN jsonb_build_object('suspended', p_suspended, 'version', v + 1);
END $$;

-- Outbound gate reads the kill switch (redefined from 0613 with the one added condition).
CREATE OR REPLACE FUNCTION outbound_enabled_now() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'integrations.outbound_enabled'), 'false') = 'true'
     AND NOT public.security_lock_active('disable_export')
     AND NOT public.external_suspended_now()
$$;

-- Weather gates read the kill switch (redefined from 2770 with the one added condition in each door).
CREATE OR REPLACE FUNCTION weather_due_json(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json(); r jsonb;
BEGIN
  IF public.external_suspended_now() OR NOT (c ->> 'enabled')::boolean THEN RETURN jsonb_build_object('config', c, 'sites', '[]'::jsonb); END IF;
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

CREATE OR REPLACE FUNCTION weather_forecast_json(p_sites uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.weather_config_json(); r jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.external_suspended_now() AND (c ->> 'enabled')::boolean AND p_sites IS NOT NULL AND cardinality(p_sites) > 0 THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('site_id', w.site_id, 'provider', w.provider, 'fetched_at', w.fetched_at, 'days', w.forecast) ORDER BY w.site_id), '[]'::jsonb)
      INTO r FROM public.site_weather w WHERE w.site_id = ANY (p_sites[1:2000]) AND w.provider = c ->> 'provider';
  END IF;
  RETURN jsonb_build_object('enabled', (c ->> 'enabled')::boolean, 'provider', c ->> 'provider', 'days', (c ->> 'days')::int,
    'thresholds', jsonb_build_object('rain_mm', (c ->> 'rain_mm')::int, 'wind_kmh', (c ->> 'wind_kmh')::int, 'heat_c', (c ->> 'heat_c')::int), 'sites', r);
END
$$;

-- OCR pending gate reads the kill switch (redefined from 0892 with the one added condition).
CREATE OR REPLACE FUNCTION public.document_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id
  WHERE NOT public.external_suspended_now()
    AND f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
    AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
         OR (f.mime_type = 'application/pdf' AND t.status = 'empty'))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['external_suspended_now()', 'admin_external_suspended_json()', 'admin_save_external_suspended(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
