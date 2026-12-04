-- 2933_photo_settings_doors: the Settings door of the two photo rules (MB-03 radius, MB-04 switch).
-- Mirror: db/sql/2933_photo_settings_doors.sql (kept identical to prisma/migrations/2933_photo_settings_doors/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- The existing audited door of the documents and QC settings (0056: documents_qc_settings_json, admin_save_documents_qc) takes two more keys:
--   photo_geofence_m        whole metres, 50 to 100000, setting qc.photo_geofence_m (default 300): how far from the site a snag photo may be taken before it is flagged outside.
--   require_in_app_camera   boolean, setting qc.require_in_app_camera (default false): refuse a snag photo that is not marked as taken with the in-app camera.
-- Nothing else changes: same rights (calc_require_admin document_types), reason, If-Match version, audit entry and key validation as the two keys of 0056.
-- The values are read with their defaults, and written by upsert, so this works whether or not the rows exist yet.
-- No role, permission key, grant or RLS change; the functions keep their owner and grants (CREATE OR REPLACE).
CREATE OR REPLACE FUNCTION documents_qc_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'new_version_inherit', coalesce((public.calc_setting('documents.new_version_inherit', 'false'::jsonb) #>> '{}')::boolean, false),
    'exif_tolerance_hours', coalesce((public.calc_setting('qc.exif_tolerance_hours', '24'::jsonb) #>> '{}')::int, 24),
    'photo_geofence_m', coalesce((public.calc_setting('qc.photo_geofence_m', '300'::jsonb) #>> '{}')::int, 300),
    'require_in_app_camera', coalesce((public.calc_setting('qc.require_in_app_camera', 'false'::jsonb) #>> '{}')::boolean, false),
    'version', coalesce((public.calc_setting('documents.qc_settings_version', '1'::jsonb) #>> '{}')::int, 1),
    'updated_at', (SELECT max(s.updated_at) FROM public.settings s WHERE s.key IN ('documents.new_version_inherit', 'qc.exif_tolerance_hours', 'qc.photo_geofence_m', 'qc.require_in_app_camera', 'documents.qc_settings_version')),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'documents.qc_settings_version'))
$$;

-- p_patch keys: new_version_inherit (boolean), exif_tolerance_hours (0 to 168), photo_geofence_m (whole metres, 50 to 100000), require_in_app_camera (boolean). Unknown keys are refused with field errors.
CREATE OR REPLACE FUNCTION admin_save_documents_qc(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; nv int; actor uuid := public.app_actor();
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/', 'code', 'required', 'message', 'Send at least one setting.'));
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_patch) ORDER BY 1 LOOP
      IF k NOT IN ('new_version_inherit', 'exif_tolerance_hours', 'photo_geofence_m', 'require_in_app_camera') THEN
        errs := errs || jsonb_build_array(jsonb_build_object('path', '/' || k, 'code', 'unknown_key', 'message', 'Unknown setting.'));
      END IF;
    END LOOP;
    IF p_patch ? 'new_version_inherit' AND jsonb_typeof(p_patch -> 'new_version_inherit') <> 'boolean' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/new_version_inherit', 'code', 'invalid', 'message', 'true or false.'));
    END IF;
    IF p_patch ? 'exif_tolerance_hours' AND (jsonb_typeof(p_patch -> 'exif_tolerance_hours') <> 'number'
        OR (p_patch ->> 'exif_tolerance_hours')::numeric NOT BETWEEN 0 AND 168 OR (p_patch ->> 'exif_tolerance_hours')::numeric <> trunc((p_patch ->> 'exif_tolerance_hours')::numeric)) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/exif_tolerance_hours', 'code', 'out_of_range', 'message', 'A whole number of hours from 0 to 168.'));
    END IF;
    IF p_patch ? 'photo_geofence_m' AND (jsonb_typeof(p_patch -> 'photo_geofence_m') <> 'number'
        OR (p_patch ->> 'photo_geofence_m')::numeric NOT BETWEEN 50 AND 100000 OR (p_patch ->> 'photo_geofence_m')::numeric <> trunc((p_patch ->> 'photo_geofence_m')::numeric)) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/photo_geofence_m', 'code', 'out_of_range', 'message', 'A whole number of metres from 50 to 100000.'));
    END IF;
    IF p_patch ? 'require_in_app_camera' AND jsonb_typeof(p_patch -> 'require_in_app_camera') <> 'boolean' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/require_in_app_camera', 'code', 'invalid', 'message', 'true or false.'));
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.qc_settings_version' FOR UPDATE;
  cur := public.documents_qc_settings_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them. Reload and try again.'));
  END IF;
  nv := (cur ->> 'version')::int + 1;
  IF p_patch ? 'new_version_inherit' THEN
    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES ('documents.new_version_inherit', p_patch -> 'new_version_inherit', actor, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  IF p_patch ? 'exif_tolerance_hours' THEN
    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES ('qc.exif_tolerance_hours', to_jsonb((p_patch ->> 'exif_tolerance_hours')::int), actor, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  IF p_patch ? 'photo_geofence_m' THEN
    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES ('qc.photo_geofence_m', to_jsonb((p_patch ->> 'photo_geofence_m')::int), actor, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  IF p_patch ? 'require_in_app_camera' THEN
    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES ('qc.require_in_app_camera', p_patch -> 'require_in_app_camera', actor, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  END IF;
  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES ('documents.qc_settings_version', to_jsonb(nv), actor, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('settings.documents_qc_set', 'setting', 'documents.qc',
    cur - 'updated_at' - 'updated_by', public.documents_qc_settings_json() - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN public.documents_qc_settings_json();
END $$;
