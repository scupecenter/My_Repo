-- 7224_photo_stamp_server_fill (MB-02): the nine stamp fields of an in-app camera photo are stored with the photo.
-- Mirror: db/sql/7224_photo_stamp_server_fill.sql (kept byte-identical to prisma/migrations/7224_photo_stamp_server_fill/migration.sql).
-- Number: 7224, the next after 7221 (7222 and 7223 are taken by other open PRs; checked against all open heads). Port of the #2931 trigger into the MB-02 carrier.
--
-- Spec (stories-mobile-readiness MB-02): a photo taken with the in-app camera stores site ID, name, address, registered coordinates, device GPS, date and time, engineer and
-- task as metadata. Drawing them on the image is the mobile app's job. The column snag_photos.stamp_meta (jsonb) existed since 0001 and was never written.
-- A BEFORE INSERT trigger fills it from the database (so the values cannot be forged by the client) when the photo is marked as taken in the app and stamp_meta is empty:
--   site_id (site code), site_name, site_address, site_lat, site_lon, device_lat, device_lon, captured_at (EXIF date, else the upload time), engineer (the uploader's name and id),
--   task (the code and name of the task the snag blocks, else the snag title). A value the database does not have is null.
-- Photos not taken in the app, and rows stored before this change, are left as they are. No role, permission key, RLS or table access is changed.
CREATE OR REPLACE FUNCTION snag_photo_stamp() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; u record; tk text;
BEGIN
  IF NOT coalesce(NEW.captured_in_app, false) OR NEW.stamp_meta IS NOT NULL THEN RETURN NEW; END IF;
  SELECT si.site_code, si.name AS site_name, si.address, si.latitude, si.longitude, sg.task_id, sg.title INTO s
    FROM public.snags sg JOIN public.sites si ON si.id = sg.site_id WHERE sg.id = NEW.snag_id;
  SELECT id, display_name INTO u FROM public.users WHERE id = NEW.uploaded_by;
  SELECT td.code || ' ' || td.name_en INTO tk FROM public.snags sg JOIN public.task_instances ti ON ti.id = sg.task_id
    JOIN public.task_definitions td ON td.id = ti.task_def_id WHERE sg.id = NEW.snag_id;
  NEW.stamp_meta := jsonb_build_object(
    'site_id', s.site_code, 'site_name', s.site_name, 'site_address', s.address,
    'site_lat', s.latitude, 'site_lon', s.longitude,
    'device_lat', NEW.gps_lat, 'device_lon', NEW.gps_lon,
    'captured_at', coalesce(NEW.exif_date, NEW.uploaded_at, clock_timestamp()),
    'engineer', jsonb_build_object('id', u.id, 'name', u.display_name),
    'task', coalesce(tk, s.title));
  RETURN NEW;
END
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_photo_stamp() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_photo_stamp() FROM PUBLIC;
END $$;

DROP TRIGGER IF EXISTS snag_photos_stamp ON public.snag_photos;
CREATE TRIGGER snag_photos_stamp BEFORE INSERT ON public.snag_photos
  FOR EACH ROW EXECUTE FUNCTION snag_photo_stamp();

-- A photo whose stamp the client sent (7221 stores it already, with the site fields overwritten by the server in the service) keeps it: the trigger returns early when stamp_meta is set.
