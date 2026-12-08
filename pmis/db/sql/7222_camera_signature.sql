-- MB-04 proof photos need the in-app camera: the admin setting qc.web_upload_allowed ("web upload allowed until go-live", default true = today's behaviour).
-- While it is true nothing changes. When an admin sets it to false (with a reason, audited) a snag fix photo, and a photo of a camera-only document slot, is refused
-- unless it carries the camera signature (the in-app camera flag together with the photo stamp of MB-02); the check is made by the API.
-- Additive: one function, and the stored text of two existing functions is patched in place (anchored, safe to run twice).
CREATE OR REPLACE FUNCTION qc_web_upload_allowed() RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT coalesce((public.calc_setting('qc.web_upload_allowed', 'true'::jsonb) #>> '{}')::boolean, true)
$$;

DO $$
BEGIN
  ALTER FUNCTION qc_web_upload_allowed() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION qc_web_upload_allowed() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION qc_web_upload_allowed() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION qc_web_upload_allowed() TO pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.documents_qc_settings_json()'::regprocedure);
  IF position('web_upload_allowed' IN def) = 0 THEN
    IF position('''geofence_radius_m'', public.qc_geofence_radius(),' IN def) = 0
       OR position('''qc.geofence_radius_m'', ''documents.qc_settings_version''' IN def) = 0 THEN RAISE EXCEPTION 'documents_qc_settings_json: anchor not found'; END IF;
    def := replace(def, '''geofence_radius_m'', public.qc_geofence_radius(),', '''geofence_radius_m'', public.qc_geofence_radius(),' || chr(10) || '    ''web_upload_allowed'', public.qc_web_upload_allowed(),');
    def := replace(def, '''qc.geofence_radius_m'', ''documents.qc_settings_version''', '''qc.geofence_radius_m'', ''qc.web_upload_allowed'', ''documents.qc_settings_version''');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.admin_save_documents_qc(jsonb, text, integer)'::regprocedure);
  IF position('web_upload_allowed' IN def) = 0 THEN
    IF position('''exif_tolerance_hours'', ''geofence_radius_m'') THEN' IN def) = 0
       OR position(E'''A whole number of metres from 50 to 5000.''));\n    END IF;' IN def) = 0
       OR position('  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_save_documents_qc: anchor not found';
    END IF;
    def := replace(def, '''exif_tolerance_hours'', ''geofence_radius_m'') THEN', '''exif_tolerance_hours'', ''geofence_radius_m'', ''web_upload_allowed'') THEN');
    def := replace(def, E'''A whole number of metres from 50 to 5000.''));\n    END IF;',
      E'''A whole number of metres from 50 to 5000.''));\n    END IF;\n    IF p_patch ? ''web_upload_allowed'' AND jsonb_typeof(p_patch -> ''web_upload_allowed'') <> ''boolean'' THEN\n      errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/web_upload_allowed'', ''code'', ''invalid'', ''message'', ''true or false.''));\n    END IF;');
    def := replace(def, '  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''',
      E'  IF p_patch ? ''web_upload_allowed'' THEN\n    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''qc.web_upload_allowed'', p_patch -> ''web_upload_allowed'', actor, now())\n    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();\n  END IF;\n  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''');
    EXECUTE def;
  END IF;
END $$;
