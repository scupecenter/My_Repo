-- 202701021311_u22_media_gallery_slots: unification U-22 step 5, the media gallery reads the snag photo files from document slots.
-- Mirror: db/sql/202701021311_u22_media_gallery_slots.sql (kept identical to prisma/migrations/202701021311_u22_media_gallery_slots/migration.sql).
--
-- What this adds.
--   1. The read switch: settings key 'u22.media_gallery' {snag_photos_from: 'row' | 'slots'} (default row), a guarded key like
--      imports.match (0931), changed only through admin_set_u22_media_gallery_read (settings admin, a reason, If-Match, audited).
--   2. When the switch is 'slots' the gallery's snag branch (apps/api/src/media/media.service.ts) takes the file facts (mime, size,
--      storage key) from the document_files row whose id IS the snag_photos id (4480), and a photo without its slot file is not listed;
--      the review and evidence state always comes from the snag_photos row, which stays the record.
-- No table, grant, role or permission change: the new functions are owned by sham_definer; the read switch pair is executable by the
-- application role like the imports.match pair of 0931.

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. The read switch (a guarded settings key, the pattern of imports.match in 0931; the row is inserted before the triggers)
-- ---------------------------------------------------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON settings TO sham_definer;
INSERT INTO settings (key, value, description, updated_at)
VALUES ('u22.media_gallery', '{"snag_photos_from": "row"}'::jsonb,
        'U-22 (4481): where the media gallery reads the snag photo file facts from, the snag_photos row of 0046 (row) or the document slot files (slots). Changed only through admin_set_u22_media_gallery_read.', now())
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS b_settings_u22_media_gallery ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_media_gallery_update ON settings;
DROP TRIGGER IF EXISTS b_settings_u22_media_gallery_delete ON settings;
CREATE TRIGGER b_settings_u22_media_gallery BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'u22.media_gallery') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_media_gallery_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.media_gallery' OR NEW.key = 'u22.media_gallery') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_u22_media_gallery_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'u22.media_gallery') EXECUTE FUNCTION settings_guarded_keys();

-- The source in force; a missing or wrong value reads as 'row'.
CREATE OR REPLACE FUNCTION u22_media_gallery_snag_from_unchecked() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'u22.media_gallery';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'object' AND v ->> 'snag_photos_from' = 'slots' THEN RETURN 'slots'; END IF;
  RETURN 'row';
END $$;

-- The app door of u22_media_gallery_snag_from_unchecked: a signed-in actor only. Internal callers use the worker directly.
CREATE OR REPLACE FUNCTION u22_media_gallery_snag_from() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN public.u22_media_gallery_snag_from_unchecked();
END $$;

CREATE OR REPLACE FUNCTION u22_media_gallery_read_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'u22.media_gallery';
  RETURN jsonb_build_object('snag_photos_from', public.u22_media_gallery_snag_from_unchecked(),
    'defaults', jsonb_build_object('snag_photos_from', 'row'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('u22.media_gallery'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_u22_media_gallery_read(p_snag_photos_from text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_snag_photos_from IS NULL OR p_snag_photos_from NOT IN ('row', 'slots') THEN errs := errs || public.reg_err_item('/snag_photos_from', 'invalid', 'row or slots.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('u22.media_gallery', '{"snag_photos_from": "row"}'::jsonb,
          'U-22 (4481): where the media gallery reads the snag photo file facts from, the snag_photos row of 0046 (row) or the document slot files (slots). Changed only through admin_set_u22_media_gallery_read.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'u22.media_gallery' FOR UPDATE;
  cur := public.u22_media_gallery_read_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = jsonb_build_object('snag_photos_from', p_snag_photos_from), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'u22.media_gallery';
  res := public.u22_media_gallery_read_json();
  PERFORM public.log_audit_write('u22_media_gallery_read_update', 'setting', 'u22.media_gallery',
    cur - 'updated_at' - 'updated_by' - 'version' - 'can_edit', res - 'updated_at' - 'updated_by' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------

-- ---------------------------------------------------------------------------------------------------------------------
-- Ownership and rights (no grant, role or permission change; the pattern of 0931)
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['u22_media_gallery_snag_from_unchecked()', 'u22_media_gallery_snag_from()', 'u22_media_gallery_read_json()', 'admin_set_u22_media_gallery_read(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY['u22_media_gallery_snag_from()', 'u22_media_gallery_read_json()', 'admin_set_u22_media_gallery_read(text,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;
