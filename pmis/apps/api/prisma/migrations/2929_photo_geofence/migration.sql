-- 2929_photo_geofence (MB-03): the geofence result of a QC snag photo is computed when the photo is stored.
-- Mirror: db/sql/2929_photo_geofence.sql (kept identical to prisma/migrations/2929_photo_geofence/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Spec (stories-mobile-readiness MB-03): a photo whose device GPS is more than 300 m from the site's registered coordinates (the distance is configurable) is accepted
-- with the flag "outside geofence" for the reviewer. Before this change snag_photos had the columns (distance_m, geofence_result, geofence_radius_m, default 300) and
-- the app sent the device point (gps_lat, gps_lon), but nothing filled the result, so it always read not_checked.
--   1. snag_photo_geofence(): BEFORE INSERT trigger on snag_photos. With a device point and a site with coordinates it sets distance_m (metres, haversine, the formula of the
--      Media gallery), geofence_radius_m and geofence_result (inside or outside). A photo without a device point gets no_gps; a site without coordinates leaves not_checked.
--      It never refuses a photo: the upload is accepted in every case.
--   2. The radius is the setting qc.photo_geofence_m (whole metres, 50 to 100000), default 300. The row is inserted here; a missing or wrong value reads as 300.
-- Not touched: the setting media.geotag (guarded; its far-from-site distance for the Media gallery stays 1000 m) and rows stored before this change (snag_photos is append-only).
-- No role, no permission key, no RLS change, no table access widened: the trigger function is a definer function nobody can call directly.
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('qc.photo_geofence_m', '300', 'Geofence radius in metres of a QC snag photo (MB-03): a device point farther than this from the site is stored as outside.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION snag_photo_geofence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE la numeric; lo numeric; v jsonb; r integer := 300; d float8;
BEGIN
  IF NEW.gps_lat IS NULL OR NEW.gps_lon IS NULL THEN
    NEW.geofence_result := 'no_gps';
    RETURN NEW;
  END IF;
  SELECT si.latitude, si.longitude INTO la, lo FROM public.snags sg JOIN public.sites si ON si.id = sg.site_id WHERE sg.id = NEW.snag_id;
  IF la IS NULL OR lo IS NULL THEN RETURN NEW; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'qc.photo_geofence_m';
  IF v IS NOT NULL AND jsonb_typeof(v) = 'number' AND (v #>> '{}')::numeric BETWEEN 50 AND 100000 THEN r := floor((v #>> '{}')::numeric)::int; END IF;
  d := 6371000 * 2 * asin(sqrt(
         power(sin(radians((la - NEW.gps_lat)::float8) / 2), 2)
         + cos(radians(NEW.gps_lat::float8)) * cos(radians(la::float8)) * power(sin(radians((lo - NEW.gps_lon)::float8) / 2), 2)));
  NEW.distance_m := round(d::numeric, 1);
  NEW.geofence_radius_m := r;
  NEW.geofence_result := CASE WHEN d > r THEN 'outside' ELSE 'inside' END::"GeofenceResult";
  RETURN NEW;
END
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_photo_geofence() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_photo_geofence() FROM PUBLIC;
END $$;

DROP TRIGGER IF EXISTS snag_photos_geofence ON public.snag_photos;
CREATE TRIGGER snag_photos_geofence BEFORE INSERT ON public.snag_photos
  FOR EACH ROW EXECUTE FUNCTION snag_photo_geofence();
