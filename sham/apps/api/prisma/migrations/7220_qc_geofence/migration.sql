-- MB-03 geofence flag: a snag fix photo is accepted as before, and its distance to the site is now written: snag_photos.distance_m, geofence_result (inside, outside, no_gps)
-- and geofence_radius_m (the radius in force at the upload). The radius is the setting qc.geofence_radius_m (default 300 m, 50 to 5000), part of the documents and QC
-- settings (GET and PUT /settings/documents-qc). A photo without a point, or a site without registered coordinates, is "no_gps". The photo is never refused here.
-- Additive: three functions, and the stored text of three existing functions is patched in place (anchored, safe to run twice).
CREATE OR REPLACE FUNCTION qc_geofence_radius() RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT greatest(50, least(5000, coalesce((public.calc_setting('qc.geofence_radius_m', '300'::jsonb) #>> '{}')::int, 300)))
$$;

-- The distance of a photo point to the registered point of the snag's site, the result and the radius in force (a stored snag photo never changes, so the upload writes them at insert).
CREATE OR REPLACE FUNCTION qc_geofence_calc(p_snag uuid, p_lat numeric, p_lon numeric) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r integer := public.qc_geofence_radius(); slat numeric; slon numeric; d numeric;
BEGIN
  SELECT st.latitude, st.longitude INTO slat, slon FROM public.snags sg JOIN public.sites st ON st.id = sg.site_id WHERE sg.id = p_snag;
  IF p_lat IS NULL OR p_lon IS NULL OR slat IS NULL OR slon IS NULL THEN
    RETURN jsonb_build_object('distance', NULL, 'result', 'no_gps', 'radius', r);
  END IF;
  d := 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(slat - p_lat) / 2), 2) + cos(radians(p_lat)) * cos(radians(slat)) * power(sin(radians(slon - p_lon) / 2), 2))));
  RETURN jsonb_build_object('distance', round(d, 1), 'result', CASE WHEN d > r THEN 'outside' ELSE 'inside' END, 'radius', r);
END $$;

DO $$
BEGIN
  ALTER FUNCTION qc_geofence_calc(uuid, numeric, numeric) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION qc_geofence_calc(uuid, numeric, numeric) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION qc_geofence_calc(uuid, numeric, numeric) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION qc_geofence_calc(uuid, numeric, numeric) TO pmis_app;
    GRANT EXECUTE ON FUNCTION qc_geofence_radius() TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  -- the snag photo upload writes the geofence result at insert
  def := pg_get_functiondef('public.qc_attach_photo(uuid, jsonb)'::regprocedure);
  IF position('qc_geofence_calc' IN def) = 0 THEN
    IF position('gps_lat, gps_lon, captured_in_app, uploaded_by,' IN def) = 0
       OR position('(p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric, coalesce(' IN def) = 0 THEN RAISE EXCEPTION 'qc_attach_photo: anchor not found'; END IF;
    def := replace(def, 'gps_lat, gps_lon, captured_in_app, uploaded_by,', 'gps_lat, gps_lon, distance_m, geofence_result, geofence_radius_m, captured_in_app, uploaded_by,');
    def := replace(def, '(p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric, coalesce(',
      '(p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric,' || chr(10) || '          (public.qc_geofence_calc(p_snag, (p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric) ->> ''distance'')::numeric,' || chr(10) ||
      '          (public.qc_geofence_calc(p_snag, (p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric) ->> ''result'')::"GeofenceResult",' || chr(10) ||
      '          (public.qc_geofence_calc(p_snag, (p_meta ->> ''device_lat'')::numeric, (p_meta ->> ''device_lon'')::numeric) ->> ''radius'')::int, coalesce(');
    EXECUTE def;
  END IF;
  -- the setting is read with the documents and QC settings
  def := pg_get_functiondef('public.documents_qc_settings_json()'::regprocedure);
  IF position('geofence_radius_m' IN def) = 0 THEN
    IF position('''version'', coalesce((public.calc_setting(''documents.qc_settings_version''' IN def) = 0 THEN RAISE EXCEPTION 'documents_qc_settings_json: anchor not found'; END IF;
    def := replace(def, '''version'', coalesce((public.calc_setting(''documents.qc_settings_version''', '''geofence_radius_m'', public.qc_geofence_radius(),' || chr(10) || '    ''version'', coalesce((public.calc_setting(''documents.qc_settings_version''');
    def := replace(def, '''qc.exif_tolerance_hours'', ''documents.qc_settings_version''', '''qc.exif_tolerance_hours'', ''qc.geofence_radius_m'', ''documents.qc_settings_version''');
    EXECUTE def;
  END IF;
  -- the admin save accepts and checks it
  def := pg_get_functiondef('public.admin_save_documents_qc(jsonb, text, integer)'::regprocedure);
  IF position('geofence_radius_m' IN def) = 0 THEN
    IF position('IF k NOT IN (''new_version_inherit'', ''exif_tolerance_hours'') THEN' IN def) = 0
       OR position(E'''A whole number of hours from 0 to 168.''));\n    END IF;' IN def) = 0
       OR position('  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_save_documents_qc: anchor not found';
    END IF;
    def := replace(def, 'IF k NOT IN (''new_version_inherit'', ''exif_tolerance_hours'') THEN', 'IF k NOT IN (''new_version_inherit'', ''exif_tolerance_hours'', ''geofence_radius_m'') THEN');
    def := replace(def, E'''A whole number of hours from 0 to 168.''));\n    END IF;',
      E'''A whole number of hours from 0 to 168.''));\n    END IF;\n    IF p_patch ? ''geofence_radius_m'' AND (jsonb_typeof(p_patch -> ''geofence_radius_m'') <> ''number''\n        OR (p_patch ->> ''geofence_radius_m'')::numeric NOT BETWEEN 50 AND 5000 OR (p_patch ->> ''geofence_radius_m'')::numeric <> trunc((p_patch ->> ''geofence_radius_m'')::numeric)) THEN\n      errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/geofence_radius_m'', ''code'', ''out_of_range'', ''message'', ''A whole number of metres from 50 to 5000.''));\n    END IF;');
    def := replace(def, '  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''',
      E'  IF p_patch ? ''geofence_radius_m'' THEN\n    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''qc.geofence_radius_m'', to_jsonb((p_patch ->> ''geofence_radius_m'')::int), actor, now())\n    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();\n  END IF;\n  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''');
    EXECUTE def;
  END IF;
END $$;
