-- 2930_photo_in_app_required (MB-04): a switch that refuses a QC fix photo not taken with the in-app camera.
-- Mirror: db/sql/2930_photo_in_app_required.sql (kept identical to prisma/migrations/2930_photo_in_app_required/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Spec (stories-mobile-readiness MB-04): once the mobile app is live a proof photo without the in-app camera mark is refused; before that the web upload is allowed.
-- The switch is the setting qc.require_in_app_camera, default false (off), so nothing changes until it is turned on.
-- This is a flag check only: the mark is the in_app_camera field the app already sends (snag_photos.captured_in_app). A cryptographic signature of the capture is
-- NOT built; the scheme is parked for the owner's decision (see HANDOVER).
-- Scope here: the photos of a QC snag fix. The document proof slots (B8, B9, D5) have no in-app mark on their upload and are listed in HANDOVER as open.
-- No role, permission key, RLS or table access is changed; the trigger function is a definer function nobody can call directly.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('qc.require_in_app_camera', 'false', 'MB-04: when true, a QC snag photo not marked as taken with the in-app camera is refused (default off, the web upload stays allowed).', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION snag_photo_require_in_app() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF coalesce(NEW.captured_in_app, false) THEN RETURN NEW; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'qc.require_in_app_camera';
  IF v = 'true'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/file', 'code', 'in_app_camera_required',
      'message', 'This photo must be taken with the in-app camera. Upload from the mobile app.'))));
  END IF;
  RETURN NEW;
END
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_photo_require_in_app() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_photo_require_in_app() FROM PUBLIC;
END $$;

DROP TRIGGER IF EXISTS snag_photos_require_in_app ON public.snag_photos;
CREATE TRIGGER snag_photos_require_in_app BEFORE INSERT ON public.snag_photos
  FOR EACH ROW EXECUTE FUNCTION snag_photo_require_in_app();
