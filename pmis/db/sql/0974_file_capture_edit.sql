-- 0974 (R3-5 / E5): inline edit of one file's own metadata in the documents list: the capture date and its "unknown" flag.
-- Additive: one function, no table, column, setting or permission change. It reuses the gate of the other document writes (doc_slot_owner_for_write: the owning task or
-- register record must be in Data Entry, the edit right of its region, the entry actor) and the same audit helper (doc_slot_audit). A reason is required.
-- Not allowed while the slot is under review, not required, or approved (not inherited): the evidence is then frozen. A withdrawn or superseded version is not editable.
CREATE OR REPLACE FUNCTION doc_set_file_capture(p_file uuid, p_capture timestamptz, p_unknown boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); s public.document_slots%ROWTYPE; owner_ jsonb; f public.document_files%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO f FROM public.document_files WHERE id = p_file;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO s FROM public.document_slots WHERE id = f.slot_id FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_read(s.is_global, s.region_id) OR (s.task_id IS NULL AND s.register_entity_id IS NULL) THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.calc_require_reason(p_reason);
  owner_ := public.doc_slot_owner_for_write(s, actor, 'edited');
  IF s.status::text IN ('in_review', 'not_required') OR (s.status::text = 'approved' AND s.inherited_at IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'File details can be edited only while the slot is not under review or approved.'));
  END IF;
  IF NOT f.is_current THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This version is already superseded or withdrawn.')); END IF;
  IF coalesce(p_unknown, false) THEN p_capture := NULL; END IF;
  IF NOT coalesce(p_unknown, false) AND p_capture IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/capture_date', 'required', 'Give the capture date, or mark it unknown.')));
  END IF;
  IF p_capture IS NOT NULL AND p_capture > now() + interval '1 day' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/capture_date', 'invalid', 'The capture date cannot be in the future.')));
  END IF;
  IF f.capture_date IS NOT DISTINCT FROM p_capture AND f.unknown_capture_date = coalesce(p_unknown, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.'));
  END IF;
  UPDATE public.document_files SET capture_date = p_capture, unknown_capture_date = coalesce(p_unknown, false) WHERE id = f.id;
  PERFORM public.doc_slot_audit(owner_, 'document_file_capture_update',
    jsonb_build_object('slot_id', s.id, 'file_id', f.id, 'capture_date', f.capture_date, 'unknown_capture_date', f.unknown_capture_date),
    jsonb_build_object('slot_id', s.id, 'file_id', f.id, 'capture_date', p_capture, 'unknown_capture_date', coalesce(p_unknown, false), 'reason', btrim(p_reason)));
  RETURN jsonb_build_object('file_id', f.id, 'capture_date', p_capture, 'unknown_capture_date', coalesce(p_unknown, false));
END $$;
ALTER FUNCTION doc_set_file_capture(uuid, timestamptz, boolean, text) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION doc_set_file_capture(uuid, timestamptz, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION doc_set_file_capture(uuid, timestamptz, boolean, text) TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION doc_set_file_capture(uuid, timestamptz, boolean, text) TO pmis_app; END IF;
END $$;
