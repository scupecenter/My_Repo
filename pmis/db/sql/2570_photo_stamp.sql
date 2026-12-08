-- 2570_photo_stamp: the photo stamp and the in-app camera record (N-132; contract 0.15.2570).
-- Mirror: db/sql/2570_photo_stamp.sql (kept identical to prisma/migrations/2570_photo_stamp/migration.sql).
--
-- Additive: one setting, nine columns on media_geo, five functions. No new table, no new policy, no new role, no new permission key.
--   Setting media.photo_stamp (Settings > Documents > Media): enabled (OFF by default), corner (top_left, top_right, bottom_left, bottom_right), lines (up to 4 of
--     site_name, site_name_ar, site_code, coordinates, date_time, gps_accuracy, uploader, task), radius_m, outside_radius (warn or block). Changed only through
--     admin_set_media_stamp (System Admin or a delegate of settings edit for all regions, a reason, If-Match, strict validation, one audit row
--     media_stamp_update); read by media_stamp_state() (any signed-in user). The same guarded-setting pattern as media.geotag (0477).
--   media_geo (0477, derived data, rows go with the file) gains what the stamped copy and the camera record need: the GPS accuracy the device reported, whether
--     the photo came from the in-app camera, the distance to the site and the outside-radius flag at upload, and the stamped COPY (storage key, SHA-256, size,
--     the lines burned in). The uploaded original is never changed: its row, its storage object and its SHA-256 stay as uploaded, and it stays the evidence.
--   media_stamp_put(kind, id, meta): the uploader of the file (once) or a settings admin writes these columns. Same authority as media_geo_put (0477).

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS gps_accuracy_m numeric(8,1) CHECK (gps_accuracy_m IS NULL OR gps_accuracy_m >= 0);
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS captured_in_app boolean NOT NULL DEFAULT false;
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamp_distance_m integer CHECK (stamp_distance_m IS NULL OR stamp_distance_m >= 0);
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS outside_radius boolean;
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamped_storage_key text;
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamped_sha256 text CHECK (stamped_sha256 IS NULL OR stamped_sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamped_size_bytes bigint CHECK (stamped_size_bytes IS NULL OR stamped_size_bytes > 0);
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamped_at timestamptz;
ALTER TABLE media_geo ADD COLUMN IF NOT EXISTS stamp_lines jsonb;
COMMENT ON COLUMN media_geo.stamped_storage_key IS 'Contract 0.15.2570: the stamped COPY of the photo (text burned into a copy at upload). The original keeps its own storage key and SHA-256 and stays the evidence.';

INSERT INTO settings (key, value, description, updated_at)
VALUES ('media.photo_stamp',
        '{"enabled": false, "corner": "bottom_left", "lines": ["site_code", "date_time"], "radius_m": 1000, "outside_radius": "warn"}'::jsonb,
        'Photo stamp (2570): text burned into a copy of a photo at upload. Off by default. Changed only through admin_set_media_stamp.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_media_stamp ON settings;
DROP TRIGGER IF EXISTS b_settings_media_stamp_update ON settings;
DROP TRIGGER IF EXISTS b_settings_media_stamp_delete ON settings;
CREATE TRIGGER b_settings_media_stamp BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'media.photo_stamp') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_media_stamp_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'media.photo_stamp' OR NEW.key = 'media.photo_stamp') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_media_stamp_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'media.photo_stamp') EXECUTE FUNCTION settings_guarded_keys();

-- strict = the write door (a bad value is a 422), lenient = the reader (a bad value reads as the default).
CREATE OR REPLACE FUNCTION media_stamp_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := '{"enabled": false, "corner": "bottom_left", "lines": ["site_code", "date_time"], "radius_m": 1000, "outside_radius": "warn"}'::jsonb;
  allowed text[] := ARRAY['site_name', 'site_name_ar', 'site_code', 'coordinates', 'date_time', 'gps_accuracy', 'uploader', 'task'];
  bad text; out jsonb := '{}'::jsonb; arr jsonb := '[]'::jsonb; el jsonb; ok boolean := true;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The photo stamp settings must be an object.'); END IF;
    RETURN d;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key
     WHERE key NOT IN ('enabled', 'corner', 'lines', 'radius_m', 'outside_radius');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'enabled') = 'boolean' THEN out := out || jsonb_build_object('enabled', p -> 'enabled');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/enabled', 'invalid', 'enabled is true or false.');
  ELSE out := out || jsonb_build_object('enabled', d -> 'enabled'); END IF;
  IF jsonb_typeof(p -> 'corner') = 'string' AND (p ->> 'corner') IN ('top_left', 'top_right', 'bottom_left', 'bottom_right') THEN out := out || jsonb_build_object('corner', p -> 'corner');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/corner', 'invalid', 'corner is top_left, top_right, bottom_left or bottom_right.');
  ELSE out := out || jsonb_build_object('corner', d -> 'corner'); END IF;
  IF jsonb_typeof(p -> 'outside_radius') = 'string' AND (p ->> 'outside_radius') IN ('warn', 'block') THEN out := out || jsonb_build_object('outside_radius', p -> 'outside_radius');
  ELSIF p_strict THEN PERFORM public.wfe_err1('/outside_radius', 'invalid', 'outside_radius is warn or block.');
  ELSE out := out || jsonb_build_object('outside_radius', d -> 'outside_radius'); END IF;
  IF jsonb_typeof(p -> 'radius_m') = 'number' AND (p ->> 'radius_m')::numeric = trunc((p ->> 'radius_m')::numeric) AND (p ->> 'radius_m')::numeric BETWEEN 50 AND 100000 THEN
    out := out || jsonb_build_object('radius_m', (p ->> 'radius_m')::int);
  ELSIF p_strict THEN PERFORM public.wfe_err1('/radius_m', 'invalid', 'radius_m is a whole number of metres from 50 to 100000.');
  ELSE out := out || jsonb_build_object('radius_m', 1000); END IF;
  IF jsonb_typeof(p -> 'lines') = 'array' AND jsonb_array_length(p -> 'lines') <= 4 THEN
    FOR el IN SELECT value FROM jsonb_array_elements(p -> 'lines') LOOP
      IF jsonb_typeof(el) = 'string' AND (el #>> '{}') = ANY (allowed) AND NOT arr @> jsonb_build_array(el) THEN arr := arr || jsonb_build_array(el);
      ELSE ok := false; END IF;
    END LOOP;
    IF NOT ok AND p_strict THEN PERFORM public.wfe_err1('/lines', 'invalid', 'Each line is one of site_name, site_name_ar, site_code, coordinates, date_time, gps_accuracy, uploader, task, once.'); END IF;
    IF NOT ok AND NOT p_strict THEN arr := d -> 'lines'; END IF;
  ELSIF p_strict THEN PERFORM public.wfe_err1('/lines', 'invalid', 'lines is a list of up to 4 lines.');
  ELSE arr := d -> 'lines'; END IF;
  RETURN out || jsonb_build_object('lines', arr);
END $$;

CREATE OR REPLACE FUNCTION media_stamp_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.media_stamp_normalize((SELECT value FROM public.settings WHERE key = 'media.photo_stamp'), false)
$$;

CREATE OR REPLACE FUNCTION media_stamp_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'media.photo_stamp';
  RETURN public.media_stamp_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('media.photo_stamp'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_media_stamp(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.media_stamp_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('media.photo_stamp', public.media_stamp_normalize(NULL, false), 'Photo stamp (2570). Changed only through admin_set_media_stamp.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'media.photo_stamp' FOR UPDATE;
  cur := public.media_stamp_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('media.photo_stamp') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the photo stamp settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'media.photo_stamp';
  res := public.media_stamp_state();
  PERFORM public.log_audit_write('media_stamp_update', 'setting', 'media.photo_stamp', cur, public.media_stamp_cfg(), btrim(p_reason));
  RETURN res;
END $$;

-- The camera record and the stamped copy of one image. p_meta: lat, lon (the device point, used only when the file has no row yet), accuracy_m, in_app,
-- distance_m, outside_radius, stamped_storage_key, stamped_sha256, stamped_size_bytes, stamp_lines. A bad value is dropped, never an error (the file is
-- already stored; this must not fail an upload). The uploader writes once; a settings admin (all regions) may replace.
CREATE OR REPLACE FUNCTION media_stamp_put(p_kind text, p_id uuid, p_meta jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); admin boolean; owner uuid; g public.media_geo%ROWTYPE;
  la numeric; lo numeric; ac numeric; app boolean; dist int; outside boolean; sk text; sh text; sz bigint; ln jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  admin := public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL;
  IF p_kind = 'document_file' THEN SELECT uploaded_by INTO owner FROM public.document_files WHERE id = p_id;
  ELSIF p_kind = 'snag_photo' THEN SELECT uploaded_by INTO owner FROM public.snag_photos WHERE id = p_id;
  ELSE RAISE EXCEPTION 'unknown media kind' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_kind = 'document_file' THEN SELECT * INTO g FROM public.media_geo WHERE doc_file_id = p_id; ELSE SELECT * INTO g FROM public.media_geo WHERE snag_photo_id = p_id; END IF;
  IF NOT admin AND (owner IS DISTINCT FROM actor OR (g.id IS NOT NULL AND (g.stamped_storage_key IS NOT NULL OR g.gps_accuracy_m IS NOT NULL OR g.captured_in_app))) THEN
    RAISE EXCEPTION 'not allowed to write the camera record of this file' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(p_meta -> 'lat') = 'number' AND jsonb_typeof(p_meta -> 'lon') = 'number'
     AND (p_meta ->> 'lat')::numeric BETWEEN -90 AND 90 AND (p_meta ->> 'lon')::numeric BETWEEN -180 AND 180
     AND NOT ((p_meta ->> 'lat')::numeric = 0 AND (p_meta ->> 'lon')::numeric = 0) THEN
    la := round((p_meta ->> 'lat')::numeric, 6); lo := round((p_meta ->> 'lon')::numeric, 6);
  END IF;
  IF jsonb_typeof(p_meta -> 'accuracy_m') = 'number' AND (p_meta ->> 'accuracy_m')::numeric BETWEEN 0 AND 99999 THEN ac := round((p_meta ->> 'accuracy_m')::numeric, 1); END IF;
  app := coalesce(p_meta ->> 'in_app' = 'true', false);
  IF jsonb_typeof(p_meta -> 'distance_m') = 'number' AND (p_meta ->> 'distance_m')::numeric BETWEEN 0 AND 20000000 THEN dist := round((p_meta ->> 'distance_m')::numeric)::int; END IF;
  IF jsonb_typeof(p_meta -> 'outside_radius') = 'boolean' THEN outside := (p_meta ->> 'outside_radius')::boolean; END IF;
  IF jsonb_typeof(p_meta -> 'stamped_storage_key') = 'string' AND length(p_meta ->> 'stamped_storage_key') BETWEEN 1 AND 300 THEN sk := p_meta ->> 'stamped_storage_key'; END IF;
  IF jsonb_typeof(p_meta -> 'stamped_sha256') = 'string' AND (p_meta ->> 'stamped_sha256') ~ '^[0-9a-f]{64}$' THEN sh := p_meta ->> 'stamped_sha256'; END IF;
  IF jsonb_typeof(p_meta -> 'stamped_size_bytes') = 'number' AND (p_meta ->> 'stamped_size_bytes')::numeric BETWEEN 1 AND 9000000000 THEN sz := (p_meta ->> 'stamped_size_bytes')::numeric::bigint; END IF;
  IF sk IS NULL OR sh IS NULL OR sz IS NULL THEN sk := NULL; sh := NULL; sz := NULL; END IF;
  IF jsonb_typeof(p_meta -> 'stamp_lines') = 'array' AND jsonb_array_length(p_meta -> 'stamp_lines') <= 4 THEN ln := p_meta -> 'stamp_lines'; END IF;
  IF p_kind = 'document_file' THEN
    INSERT INTO public.media_geo (doc_file_id, lat, lon, source, scanned_at)
    VALUES (p_id, la, lo, CASE WHEN la IS NULL THEN 'none' ELSE 'device' END, clock_timestamp()) ON CONFLICT (doc_file_id) DO NOTHING;
    UPDATE public.media_geo SET gps_accuracy_m = coalesce(ac, gps_accuracy_m), captured_in_app = captured_in_app OR app, stamp_distance_m = coalesce(dist, stamp_distance_m),
      outside_radius = coalesce(outside, outside_radius), stamped_storage_key = coalesce(sk, stamped_storage_key), stamped_sha256 = coalesce(sh, stamped_sha256),
      stamped_size_bytes = coalesce(sz, stamped_size_bytes), stamped_at = CASE WHEN sk IS NULL THEN stamped_at ELSE clock_timestamp() END, stamp_lines = coalesce(ln, stamp_lines)
     WHERE doc_file_id = p_id;
  ELSE
    INSERT INTO public.media_geo (snag_photo_id, lat, lon, source, scanned_at)
    VALUES (p_id, la, lo, CASE WHEN la IS NULL THEN 'none' ELSE 'device' END, clock_timestamp()) ON CONFLICT (snag_photo_id) DO NOTHING;
    UPDATE public.media_geo SET gps_accuracy_m = coalesce(ac, gps_accuracy_m), captured_in_app = captured_in_app OR app, stamp_distance_m = coalesce(dist, stamp_distance_m),
      outside_radius = coalesce(outside, outside_radius), stamped_storage_key = coalesce(sk, stamped_storage_key), stamped_sha256 = coalesce(sh, stamped_sha256),
      stamped_size_bytes = coalesce(sz, stamped_size_bytes), stamped_at = CASE WHEN sk IS NULL THEN stamped_at ELSE clock_timestamp() END, stamp_lines = coalesce(ln, stamp_lines)
     WHERE snag_photo_id = p_id;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_stamp_normalize(jsonb,boolean)', 'media_stamp_cfg()', 'media_stamp_state()', 'admin_set_media_stamp(jsonb,text,integer)', 'media_stamp_put(text,uuid,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION media_stamp_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_media_stamp(jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION media_stamp_put(text, uuid, jsonb) TO pmis_app;
    REVOKE ALL ON FUNCTION media_stamp_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION media_stamp_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('media_stamp_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'media.photo_stamp', 'table', 'media_geo (columns)', 'read', 'media_stamp_state', 'write', 'admin_set_media_stamp', 'put', 'media_stamp_put', 'audit', jsonb_build_array('media_stamp_update')),
        'Photo stamp and in-app camera record, set from Settings > Documents > Media (migration 2570).');
