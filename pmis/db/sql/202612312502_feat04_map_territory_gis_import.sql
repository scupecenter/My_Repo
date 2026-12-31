-- 202612312502_feat04_map_territory_gis_import (FEAT-04): the map territory
-- is the map.territory setting (name, bounds, outline GeoJSON, projection
-- note, default centre), site_has_coordinates(lat, lon) reads it, and network
-- files (KML/KMZ, GeoJSON, Shapefile zip, GPX) import into gis_features with
-- preview, coordinate check and rollback by batch. The import switch ships
-- OFF. No country bounds remain in API code.
-- Mirror: apps/api/prisma/migrations/202612312502_feat04_map_territory_gis_import/migration.sql (byte-identical).
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.gis_import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  filename text NOT NULL,
  format text NOT NULL CHECK (format IN ('kml','kmz','geojson','gpx','shapefile')),
  layer_id uuid,
  feature_count int NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'committed' CHECK (state IN ('committed','rolled_back')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rolled_back_at timestamptz);
CREATE TABLE IF NOT EXISTS public.gis_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  layer_id uuid,
  network_id uuid,
  site_id uuid,
  asset_id uuid,
  geometry jsonb NOT NULL CHECK (jsonb_typeof(geometry) = 'object'),
  properties jsonb NOT NULL DEFAULT '{}'::jsonb,
  source_file_id uuid REFERENCES public.gis_import_batches(id) ON DELETE CASCADE,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS gis_features_batch_idx ON public.gis_features (source_file_id);
CREATE INDEX IF NOT EXISTS gis_features_layer_idx ON public.gis_features (layer_id);

CREATE OR REPLACE FUNCTION public.map_territory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('map.territory');
BEGIN
  RETURN '{"name":"Libya","bounds":{"lat_min":18,"lat_max":34.5,"lon_min":8,"lon_max":26},"outline":null,"projection_note":"","centre":{"lat":26.3,"lon":17.2}}'::jsonb
    || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.map_territory_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: admin.settings write door, audited by the settings writer.
DECLARE b jsonb := p -> 'bounds';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p ->> 'name','') = ''
     OR (b ->> 'lat_min')::numeric NOT BETWEEN -90 AND 90
     OR (b ->> 'lat_max')::numeric NOT BETWEEN -90 AND 90
     OR (b ->> 'lat_min')::numeric >= (b ->> 'lat_max')::numeric
     OR (b ->> 'lon_min')::numeric NOT BETWEEN -180 AND 180
     OR (b ->> 'lon_max')::numeric NOT BETWEEN -180 AND 180
     OR (b ->> 'lon_min')::numeric >= (b ->> 'lon_max')::numeric THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('map.territory', p, 'Map territory (FEAT-04)', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  RETURN public.map_territory();
END $$;

-- The one coordinate rule: inside the configured territory bounds, exclusive.
CREATE OR REPLACE FUNCTION public.site_has_coordinates(p_lat double precision, p_lon double precision)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b jsonb := public.map_territory() -> 'bounds';
BEGIN
  RETURN p_lat IS NOT NULL AND p_lon IS NOT NULL
    AND p_lat > (b ->> 'lat_min')::double precision
    AND p_lat < (b ->> 'lat_max')::double precision
    AND p_lon > (b ->> 'lon_min')::double precision
    AND p_lon < (b ->> 'lon_max')::double precision;
END $$;

CREATE OR REPLACE FUNCTION public.gis_import_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb := public.settings_effective('gis.import');
BEGIN
  RETURN '{"enabled":false}'::jsonb || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.gis_import_gate(p_write boolean) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.gis_import_cfg() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF p_write THEN PERFORM public.calc_require_admin('admin.settings', true); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.gis_import_commit(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: import write door; one batch row owns every feature it lands.
DECLARE v_batch uuid; v_count int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.gis_import_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.gis_import_batches (filename, format, layer_id)
  VALUES (p ->> 'filename', p ->> 'format', nullif(p ->> 'layer_id','')::uuid)
  RETURNING id INTO v_batch;
  INSERT INTO public.gis_features (layer_id, network_id, site_id, asset_id, geometry, properties, source_file_id)
  SELECT nullif(p ->> 'layer_id','')::uuid,
         nullif(x ->> 'network_id','')::uuid, nullif(x ->> 'site_id','')::uuid,
         nullif(x ->> 'asset_id','')::uuid, x -> 'geometry',
         coalesce(x -> 'properties', '{}'::jsonb), v_batch
  FROM jsonb_array_elements(coalesce(p -> 'features', '[]'::jsonb)) x;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.gis_import_batches SET feature_count = v_count WHERE id = v_batch;
  RETURN jsonb_build_object('batch_id', v_batch, 'features', v_count);
END $$;

CREATE OR REPLACE FUNCTION public.gis_import_rollback(p_batch uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: rollback removes exactly the features of one batch.
DECLARE v_count int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.gis_import_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.gis_features WHERE source_file_id = p_batch;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE public.gis_import_batches
     SET state = 'rolled_back', rolled_back_at = now()
   WHERE id = p_batch AND state = 'committed';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('batch_id', p_batch, 'removed', v_count);
END $$;

CREATE OR REPLACE FUNCTION public.gis_features_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: read door for the map settings screen.
BEGIN
  RETURN jsonb_build_object(
    'territory', public.map_territory(),
    'cfg', public.gis_import_cfg(),
    'batches', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.gis_import_batches ORDER BY created_at DESC LIMIT 50) x), '[]'::jsonb),
    'features', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (SELECT * FROM public.gis_features ORDER BY created_at DESC LIMIT 500) x), '[]'::jsonb),
    'kpi', jsonb_build_object(
      'features', (SELECT count(*) FROM public.gis_features),
      'batches', (SELECT count(*) FROM public.gis_import_batches WHERE state = 'committed')));
END $$;

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['gis_import_batches','gis_features'] LOOP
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
  ('map.territory','map','object',
   '{"name":"Libya","bounds":{"lat_min":18,"lat_max":34.5,"lon_min":8,"lon_max":26},"outline":null,"projection_note":"","centre":{"lat":26.3,"lon":17.2}}'::jsonb,
   'map_territory_save','/settings/screens/map',
   'Map territory: name, bounds, outline GeoJSON, projection note, default centre. Sites inside the bounds have coordinates; no code change for another territory.',
   '202612312502 FEAT-04',now(),ARRAY['global'],'{"required_keys":["name","bounds"]}'::jsonb,
   '{"control":"json","section":"screens/map","label_en":"Map territory","label_ar":"إقليم الخريطة","order":60}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/map","en":"Map settings screen","ar":"شاشة إعدادات الخريطة"}]'::jsonb),
  ('gis.import','map','object',
   '{"enabled":false}'::jsonb,
   NULL,'/settings/screens/map',
   'Network file import (KML/KMZ, GeoJSON, Shapefile zip, GPX) into gis_features with preview and rollback by batch. OFF by default.',
   '202612312502 FEAT-04',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"screens/map","label_en":"GIS import","label_ar":"استيراد GIS","order":61}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/screens/map","en":"Map settings screen","ar":"شاشة إعدادات الخريطة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['map_territory()','map_territory_save(jsonb,text)','site_has_coordinates(double precision,double precision)','gis_import_cfg()','gis_import_gate(boolean)','gis_import_commit(jsonb,text)','gis_import_rollback(uuid,text)','gis_features_json()'] LOOP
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
