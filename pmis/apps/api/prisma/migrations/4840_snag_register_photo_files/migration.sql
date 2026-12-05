-- 4840_snag_register_photo_files (contract 0.15.4840, U-17 rest, step 7): the photo files of a snag read by the register 'snags' through the existing store. Mirror: apps/api/prisma/migrations/4840_snag_register_photo_files/migration.sql
--
-- Additive: one view and one check function. No row is copied and no file moves.
-- The photos stay in snag_photos. That table keeps what the documents library cannot hold: the EXIF date, the geofence result, the capture stamp, the withdraw and reject marks and the
-- guard that a stored photo is never deleted (snag_photos_guard). Copying the files into document_files would drop those rules, so the register reads the same rows and the same storage key.
--   snag_register_photo_files (view, security invoker, so the region rules of snag_photos and register_records apply): one row per stored photo of a copied snag
--     (record_id, snag_id, slot = the shot type or 'photo', storage_key, mime_type, size_bytes, sha256, uploaded_by, uploaded_at, state = accepted | pending_evidence | withdrawn | rejected).
--   snag_photos_parity(): photos whose snag has no copied row, and photos whose shot type is not a slot of the type of their snag (empty = in step).
-- No new permission key, no role, no access widening.
CREATE OR REPLACE VIEW snag_register_photo_files WITH (security_invoker = true) AS
  SELECT r.id AS record_id, p.snag_id, coalesce(p.shot_type, 'photo') AS slot, p.storage_key, p.mime_type, p.size_bytes, p.sha256, p.uploaded_by, p.uploaded_at,
         CASE WHEN p.withdrawn_at IS NOT NULL THEN 'withdrawn' WHEN p.rejected_at IS NOT NULL THEN 'rejected' ELSE p.evidence_status END AS state
  FROM snag_photos p
  JOIN register_records r ON r.register_key = 'snags' AND r.entity_id = p.snag_id AND r.data ? 'snag_id';

CREATE OR REPLACE FUNCTION snag_photos_parity() RETURNS TABLE (snag_id uuid, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT p.snag_id, 'photo of a snag that is not copied'::text FROM public.snag_photos p
   WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.register_key = 'snags' AND r.entity_id = p.snag_id)
  UNION ALL
  SELECT DISTINCT p.snag_id, 'shot type is not a slot of the snag type' FROM public.snag_photos p
   JOIN public.snags s ON s.id = p.snag_id
   JOIN public.snag_types st ON st.id = s.snag_type_id
   WHERE public.app_actor() IS NOT NULL AND p.shot_type IS NOT NULL
     AND jsonb_typeof(st.required_shots) = 'array' AND jsonb_array_length(st.required_shots) > 0
     AND NOT (st.required_shots ? p.shot_type);
$$;

DO $$
BEGIN
  ALTER FUNCTION snag_photos_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_photos_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_photos_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_photos_parity() TO pmis_app;
    GRANT SELECT ON snag_register_photo_files TO pmis_app;
  END IF;
END $$;
