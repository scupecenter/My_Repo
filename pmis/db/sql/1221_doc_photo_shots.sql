-- 1222_doc_photo_shots: named shots of a photo document (N-100, the step after the blocking photo minimum of 0.15.875). The
-- photo_rules of a document type can name the shots a photo set needs (shot_types, an existing list of the rules); the new
-- shots_required flag (off by default) asks that every named shot is present. Additive and idempotent. Mirror:
-- db/sql/1221_doc_photo_shots.sql (kept byte-identical).
--   1. document_files.shot_type: the shot one uploaded version belongs to (nullable; null = untagged). Set only through
--      doc_set_file_shot, by the person who uploaded the version (the shape of doc_mark_file, 0555), validated against the
--      shot_types of the slot's effective photo_rules; null clears the tag. The upload itself is unchanged:
--      doc_attach_file is not touched; the service calls doc_set_file_shot right after it, the way it calls doc_mark_file
--      for the signed / stamped markers.
--   2. Nothing new blocks by itself: the send gate reads the tag only when the effective photo_rules carry blocks_send AND
--      shots_required (both off by default), and a slot built from an earlier version of the type keeps the rules of its
--      own version.
-- No table, no grant, no permission or visibility change.

ALTER TABLE document_files ADD COLUMN IF NOT EXISTS shot_type text;
COMMENT ON COLUMN document_files.shot_type IS 'N-100: the named shot this version belongs to (one of the slot''s photo_rules.shot_types); null = untagged. Set by doc_set_file_shot only.';

-- The shot tag of a file the caller uploaded (the upload dialog sends it right after the upload; a later call may correct it,
-- null clears it). The shot must be one of the shot_types of the slot's effective photo_rules.
CREATE OR REPLACE FUNCTION doc_set_file_shot(p_file uuid, p_shot text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); f public.document_files%ROWTYPE; s public.document_slots%ROWTYPE; spec jsonb; shots text[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'document shots: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.document_files WHERE id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id;
  IF NOT public.app_region_read(s.is_global, s.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  IF f.uploaded_by <> actor THEN
    PERFORM public.wf_err('not_eligible_holder', jsonb_build_object('detail', 'Only the person who uploaded a version names its shot.'));
  END IF;
  IF p_shot IS NOT NULL THEN
    spec := public.doc_slot_spec(f.slot_id);
    shots := ARRAY(SELECT x FROM jsonb_array_elements_text(coalesce(spec -> 'photo_rules' -> 'shot_types', '[]'::jsonb)) x);
    IF btrim(p_shot) = '' OR length(p_shot) > 60 OR NOT (p_shot = ANY (shots)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/shot_type', 'unknown_shot', 'Not a shot this document names.')));
    END IF;
  END IF;
  UPDATE public.document_files SET shot_type = p_shot WHERE id = p_file;
  PERFORM public.log_audit_write('document_file_shot', 'document_file', p_file::text, jsonb_build_object('shot_type', f.shot_type), jsonb_build_object('shot_type', p_shot), 'Photo shot tag', NULL, s.region_id);
  RETURN jsonb_build_object('shot_type', p_shot);
END $$;

DO $$
BEGIN
  ALTER FUNCTION doc_set_file_shot(uuid, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION doc_set_file_shot(uuid, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION doc_set_file_shot(uuid, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION doc_set_file_shot(uuid, text) TO pmis_app;
  END IF;
END $$;
