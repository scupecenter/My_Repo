-- 6202_media_geo_scan_job (ML-06): the scheduled geo scan. Additive. No table grant, no role or permission change.
-- Mirror: db/sql/6202_media_geo_scan_job.sql (kept identical to prisma/migrations/6202_media_geo_scan_job/migration.sql).
--
-- Until now the images stored before the setting media.geotag existed (and any that missed their upload scan) were read only by the explicit scan of a settings
-- admin (media_geo_pending / media_geo_put, 0477, both need that admin). This adds the same scan as one tick of the scheduler, without a signed-in person.
--
-- Every new function answers only inside the signed request context of a background job named `media_geo_scan` with no signed-in person (log_ctx_values(), the
-- context the API signs; a request of a person is refused with insufficient_privilege). They are owned by pmis_definer, REVOKE PUBLIC, EXECUTE to pmis_app, and
-- the job still has no read or write on media_geo itself.
--   media_geo_job_gate()            internal: raises unless the context is that job. Not granted to pmis_app.
--   media_geo_job_state()           the media.geotag settings (the same value media_geo_state returns, minus the admin flags).
--   media_geo_pending_job(n)        the same list as media_geo_pending (images without a row, oldest first), at most 200 per call.
--   media_geo_put_job(kind, id, m)  writes the row of one image the same way media_geo_put does, but only when the image has no row: the job never replaces one.
--   media_geo_scan_record(done)     one audit row `media_geo_scan_job` (no actor, via job) when done > 0; returns how many images are still waiting.
-- The scheduler registry gets the tick `media_geo_scan` (hourly), so an admin can switch it off in Settings > Schedules.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION media_geo_job_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c jsonb := public.log_ctx_values();
BEGIN
  IF public.app_actor() IS NOT NULL OR coalesce(c ->> 'via', '') <> 'job' OR coalesce(c ->> 'job_name', '') <> 'media_geo_scan' THEN
    RAISE EXCEPTION 'this function is for the media_geo_scan job only' USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION media_geo_job_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.media_geo_job_gate();
  RETURN public.media_geo_cfg();
END $$;

CREATE OR REPLACE FUNCTION media_geo_pending_job(p_limit integer) RETURNS TABLE (kind text, id uuid, storage_key text, mime_type text, size_bytes bigint, device_lat numeric, device_lon numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.media_geo_job_gate();
  RETURN QUERY
  SELECT x.k, x.i, x.sk, x.mt, x.sz, x.dlat, x.dlon FROM (
    SELECT 'document_file'::text AS k, f.id AS i, f.storage_key AS sk, f.mime_type AS mt, f.size_bytes AS sz, NULL::numeric AS dlat, NULL::numeric AS dlon, f.uploaded_at AS at
      FROM public.document_files f LEFT JOIN public.media_geo g ON g.doc_file_id = f.id
     WHERE g.id IS NULL AND f.withdrawn_at IS NULL AND f.is_current AND f.mime_type LIKE 'image/%' AND f.storage_key IS NOT NULL
    UNION ALL
    SELECT 'snag_photo'::text, p.id, p.storage_key, p.mime_type, p.size_bytes, p.gps_lat, p.gps_lon, p.uploaded_at
      FROM public.snag_photos p LEFT JOIN public.media_geo g ON g.snag_photo_id = p.id
     WHERE g.id IS NULL AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.mime_type LIKE 'image/%' AND p.storage_key IS NOT NULL
  ) x ORDER BY x.at, x.i LIMIT greatest(1, least(coalesce(p_limit, 100), 200));
END $$;

CREATE OR REPLACE FUNCTION media_geo_put_job(p_kind text, p_id uuid, p_meta jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  la numeric; lo numeric; al numeric; src text; kind text; ta timestamptz; w int; h int;
BEGIN
  PERFORM public.media_geo_job_gate();
  IF p_kind NOT IN ('document_file', 'snag_photo') THEN RAISE EXCEPTION 'unknown media kind' USING ERRCODE = 'invalid_parameter_value'; END IF;
  IF p_kind = 'document_file' AND NOT EXISTS (SELECT 1 FROM public.document_files WHERE id = p_id) THEN RETURN; END IF;
  IF p_kind = 'snag_photo' AND NOT EXISTS (SELECT 1 FROM public.snag_photos WHERE id = p_id) THEN RETURN; END IF;
  IF jsonb_typeof(p_meta -> 'lat') = 'number' AND jsonb_typeof(p_meta -> 'lon') = 'number'
     AND (p_meta ->> 'lat')::numeric BETWEEN -90 AND 90 AND (p_meta ->> 'lon')::numeric BETWEEN -180 AND 180
     AND NOT ((p_meta ->> 'lat')::numeric = 0 AND (p_meta ->> 'lon')::numeric = 0) THEN
    la := round((p_meta ->> 'lat')::numeric, 6); lo := round((p_meta ->> 'lon')::numeric, 6);
  END IF;
  IF jsonb_typeof(p_meta -> 'alt_m') = 'number' AND (p_meta ->> 'alt_m')::numeric BETWEEN -500 AND 99999 THEN al := round((p_meta ->> 'alt_m')::numeric, 1); END IF;
  src := CASE WHEN la IS NULL THEN 'none' WHEN p_meta ->> 'source' = 'device' THEN 'device' ELSE 'exif' END;
  kind := CASE WHEN p_meta ->> 'media_kind' IN ('panorama', 'drone') THEN p_meta ->> 'media_kind' ELSE 'photo' END;
  IF jsonb_typeof(p_meta -> 'taken_at') = 'string' AND (p_meta ->> 'taken_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' THEN
    BEGIN ta := (p_meta ->> 'taken_at')::timestamptz; EXCEPTION WHEN others THEN ta := NULL; END;
  END IF;
  IF jsonb_typeof(p_meta -> 'width_px') = 'number' AND (p_meta ->> 'width_px')::numeric BETWEEN 1 AND 200000 THEN w := (p_meta ->> 'width_px')::numeric::int; END IF;
  IF jsonb_typeof(p_meta -> 'height_px') = 'number' AND (p_meta ->> 'height_px')::numeric BETWEEN 1 AND 200000 THEN h := (p_meta ->> 'height_px')::numeric::int; END IF;
  IF p_kind = 'document_file' THEN
    INSERT INTO public.media_geo (doc_file_id, lat, lon, alt_m, taken_at, source, media_kind, make, model, width_px, height_px, scanned_at)
    VALUES (p_id, la, lo, al, ta, src, kind, left(p_meta ->> 'make', 40), left(p_meta ->> 'model', 60), w, h, clock_timestamp())
    ON CONFLICT (doc_file_id) DO NOTHING;
  ELSE
    INSERT INTO public.media_geo (snag_photo_id, lat, lon, alt_m, taken_at, source, media_kind, make, model, width_px, height_px, scanned_at)
    VALUES (p_id, la, lo, al, ta, src, kind, left(p_meta ->> 'make', 40), left(p_meta ->> 'model', 60), w, h, clock_timestamp())
    ON CONFLICT (snag_photo_id) DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION media_geo_scan_record(p_done integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pend integer;
BEGIN
  PERFORM public.media_geo_job_gate();
  SELECT (SELECT count(*) FROM public.document_files f LEFT JOIN public.media_geo g ON g.doc_file_id = f.id
           WHERE g.id IS NULL AND f.withdrawn_at IS NULL AND f.is_current AND f.mime_type LIKE 'image/%' AND f.storage_key IS NOT NULL)
       + (SELECT count(*) FROM public.snag_photos p LEFT JOIN public.media_geo g ON g.snag_photo_id = p.id
           WHERE g.id IS NULL AND p.withdrawn_at IS NULL AND p.rejected_at IS NULL AND p.mime_type LIKE 'image/%' AND p.storage_key IS NOT NULL)
    INTO pend;
  IF coalesce(p_done, 0) > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, after, reason) VALUES ('media_geo_scan_job', 'media_geo', jsonb_build_object('scanned', p_done, 'pending', pend), 'Automatic geo scan');
  END IF;
  RETURN pend;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['media_geo_job_gate()', 'media_geo_job_state()', 'media_geo_pending_job(integer)', 'media_geo_put_job(text,uuid,jsonb)', 'media_geo_scan_record(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION media_geo_job_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION media_geo_pending_job(integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION media_geo_put_job(text, uuid, jsonb) TO pmis_app;
    GRANT EXECUTE ON FUNCTION media_geo_scan_record(integer) TO pmis_app;
  END IF;
END $$;

INSERT INTO job_registry (code, label_en, label_ar, cadence)
VALUES ('media_geo_scan', 'Photo location scan', 'مسح مواقع الصور', 'hourly')
ON CONFLICT (code) DO NOTHING;
