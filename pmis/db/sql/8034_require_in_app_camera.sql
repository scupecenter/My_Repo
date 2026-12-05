-- 8034_require_in_app_camera (MB-04): the Settings door of the switch "require the in-app camera" for a QC snag fix photo.
-- Mirror: db/sql/8034_require_in_app_camera.sql (kept identical to prisma/migrations/8034_require_in_app_camera/migration.sql).
-- The documents and QC settings door (0056, patched by 7220 for the geofence radius) takes one more key, read and written like the others:
--   require_in_app_camera   boolean, setting qc.require_in_app_camera (default false). Off by default, so the web upload stays allowed until the mobile app is live.
-- Same rights (calc_require_admin document_types), reason, If-Match version, audit entry and key validation as the existing keys. This migration stores and reads the switch only.
-- Stored text of two existing functions is patched in place (anchored on the 7220 text, safe to run twice). No role, permission key, grant or RLS change.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.documents_qc_settings_json()'::regprocedure);
  IF position('require_in_app_camera' IN def) = 0 THEN
    IF position('''version'', coalesce((public.calc_setting(''documents.qc_settings_version''' IN def) = 0
       OR position('''qc.geofence_radius_m'', ''documents.qc_settings_version''' IN def) = 0 THEN RAISE EXCEPTION 'documents_qc_settings_json: anchor not found'; END IF;
    def := replace(def, '''version'', coalesce((public.calc_setting(''documents.qc_settings_version''', '''require_in_app_camera'', coalesce((public.calc_setting(''qc.require_in_app_camera'', ''false''::jsonb) #>> ''{}'')::boolean, false),' || chr(10) || '    ''version'', coalesce((public.calc_setting(''documents.qc_settings_version''');
    def := replace(def, '''qc.geofence_radius_m'', ''documents.qc_settings_version''', '''qc.geofence_radius_m'', ''qc.require_in_app_camera'', ''documents.qc_settings_version''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.admin_save_documents_qc(jsonb, text, integer)'::regprocedure);
  IF position('require_in_app_camera' IN def) = 0 THEN
    IF position('''exif_tolerance_hours'', ''geofence_radius_m'') THEN' IN def) = 0
       OR position(E'''A whole number of metres from 50 to 5000.''));\n    END IF;' IN def) = 0
       OR position('  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_save_documents_qc: anchor not found';
    END IF;
    def := replace(def, '''exif_tolerance_hours'', ''geofence_radius_m'') THEN', '''exif_tolerance_hours'', ''geofence_radius_m'', ''require_in_app_camera'') THEN');
    def := replace(def, E'''A whole number of metres from 50 to 5000.''));\n    END IF;',
      E'''A whole number of metres from 50 to 5000.''));\n    END IF;\n    IF p_patch ? ''require_in_app_camera'' AND jsonb_typeof(p_patch -> ''require_in_app_camera'') <> ''boolean'' THEN\n      errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/require_in_app_camera'', ''code'', ''invalid'', ''message'', ''true or false.''));\n    END IF;');
    def := replace(def, '  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''',
      E'  IF p_patch ? ''require_in_app_camera'' THEN\n    INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''qc.require_in_app_camera'', p_patch -> ''require_in_app_camera'', actor, now())\n    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now();\n  END IF;\n  INSERT INTO public.settings (key, value, updated_by, updated_at) VALUES (''documents.qc_settings_version''');
    EXECUTE def;
  END IF;
END $$;
