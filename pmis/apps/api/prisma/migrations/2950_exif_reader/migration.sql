-- 2950_exif_reader: the switch of the shared EXIF reader (ENG-21; contract 0.15.2950).
-- Mirror: db/sql/2950_exif_reader.sql (kept identical to prisma/migrations/2950_exif_reader/migration.sql).
--
-- Additive: one setting and four functions. No new table, no column, no new policy, no new role, no new permission key.
--   Setting media.exif_reader (Settings > Documents > Media): use_device_fix (OFF by default). A photo taken with the in-app camera (N-132) carries no EXIF block; when
--     this is ON its device clock stands in for the missing capture date (so it is not flagged "unknown capture date") and the device point stands in for the missing
--     EXIF point. OFF: such a photo is treated exactly as before. A photo that has EXIF is never changed by this switch.
--   Changed only through admin_set_media_exif (System Admin or a delegate of settings edit for all regions, a reason, If-Match, strict validation, one audit row
--     media_exif_update); read by media_exif_state() (any signed-in user). The same guarded-setting pattern as media.geotag (0477) and media.photo_stamp (2570).

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('media.exif_reader', '{"use_device_fix": false}'::jsonb,
        'Shared EXIF reader (2950): the in-app camera device time and point stand in for a missing EXIF. Off by default. Changed only through admin_set_media_exif.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_media_exif ON settings;
DROP TRIGGER IF EXISTS b_settings_media_exif_update ON settings;
DROP TRIGGER IF EXISTS b_settings_media_exif_delete ON settings;
CREATE TRIGGER b_settings_media_exif BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'media.exif_reader') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_media_exif_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'media.exif_reader' OR NEW.key = 'media.exif_reader') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_media_exif_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'media.exif_reader') EXECUTE FUNCTION settings_guarded_keys();

CREATE OR REPLACE FUNCTION media_exif_normalize(p jsonb, p_strict boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bad text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    IF p_strict THEN PERFORM public.wfe_err1('/', 'invalid', 'The EXIF reader settings must be an object.'); END IF;
    RETURN '{"use_device_fix": false}'::jsonb;
  END IF;
  IF p_strict THEN
    SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p) key WHERE key NOT IN ('use_device_fix');
    IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  END IF;
  IF jsonb_typeof(p -> 'use_device_fix') = 'boolean' THEN RETURN jsonb_build_object('use_device_fix', p -> 'use_device_fix'); END IF;
  IF p_strict THEN PERFORM public.wfe_err1('/use_device_fix', 'invalid', 'use_device_fix is true or false.'); END IF;
  RETURN '{"use_device_fix": false}'::jsonb;
END $$;

CREATE OR REPLACE FUNCTION media_exif_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.media_exif_normalize((SELECT value FROM public.settings WHERE key = 'media.exif_reader'), false)
$$;

CREATE OR REPLACE FUNCTION media_exif_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'media.exif_reader';
  RETURN public.media_exif_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('media.exif_reader'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_media_exif(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  nxt := public.media_exif_normalize(p_body, true);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('media.exif_reader', public.media_exif_normalize(NULL, false), 'Shared EXIF reader (2950). Changed only through admin_set_media_exif.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'media.exif_reader' FOR UPDATE;
  cur := public.media_exif_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('media.exif_reader') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the EXIF reader settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'media.exif_reader';
  res := public.media_exif_state();
  PERFORM public.log_audit_write('media_exif_update', 'setting', 'media.exif_reader', cur, public.media_exif_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_exif_normalize(jsonb,boolean)', 'media_exif_cfg()', 'media_exif_state()', 'admin_set_media_exif(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION media_exif_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_media_exif(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION media_exif_normalize(jsonb, boolean) FROM pmis_app;
    REVOKE ALL ON FUNCTION media_exif_cfg() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('media_exif_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'media.exif_reader', 'read', 'media_exif_state', 'write', 'admin_set_media_exif', 'audit', jsonb_build_array('media_exif_update')),
        'Shared EXIF reader switch, set from Settings > Documents > Media (migration 2950).');
