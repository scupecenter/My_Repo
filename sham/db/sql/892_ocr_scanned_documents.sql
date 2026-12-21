-- 0892: OCR of scanned documents (the second half of N-090, contract 0.15.892). Additive: one column and three
-- functions, no change to existing behaviour. When the System Admin switch documents.ocr_enabled is on (the default
-- is off), the background indexing pass also reads clean-scan image files whose text row is unsupported or empty,
-- and clean-scan PDF files without a text layer (status empty; the pages are rendered and read, the first 20), with OCR
-- and writes the found text into document_texts, so global search finds scanned documents. ocr_at marks
-- the attempt, so a file is OCRed once. No permission change: the same definer-door pattern as 0255, RLS unchanged.
-- The switch is saved with a reason and If-Match and audited, like every guarded setting save (0543 shape).
-- Mirror: db/sql/892_ocr_scanned_documents.sql (kept byte-identical).

ALTER TABLE public.document_texts ADD COLUMN IF NOT EXISTS ocr_at timestamptz;

-- Files still to OCR: current, clean scan, never OCRed: image files with an unsupported or empty text row, and PDF files without a text layer.
CREATE OR REPLACE FUNCTION public.document_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id
  WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
    AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
         OR (f.mime_type = 'application/pdf' AND t.status = 'empty'))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

-- The OCR writer: stores the found text (normalised with search_norm, like document_text_put) and stamps the attempt.
CREATE OR REPLACE FUNCTION public.document_ocr_put(p_file uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_norm text;
BEGIN
  IF p_status NOT IN ('done', 'empty') THEN RAISE EXCEPTION 'document_ocr_put: bad status'; END IF;
  v_norm := CASE WHEN p_status = 'done' THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  UPDATE public.document_texts
  SET status = p_status, text_norm = v_norm, chars = length(v_norm), extracted_at = now(), ocr_at = now()
  WHERE file_id = p_file;
  IF NOT FOUND THEN RAISE EXCEPTION 'document_ocr_put: unknown file'; END IF;
END $$;

-- The System Admin switch (guarded writer, 0543 shape): a reason and If-Match, audited document_ocr_update.
CREATE OR REPLACE FUNCTION public.admin_save_document_ocr(p_on boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'OCR switch: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_on IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/enabled', 'required', 'true or false.')))); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.ocr_enabled' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'documents.ocr_enabled';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF coalesce((cur ->> 'enabled')::boolean, false) IS NOT DISTINCT FROM p_on THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  before := jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('documents.ocr_enabled', jsonb_build_object('version', v + 1, 'enabled', p_on),
          'OCR of scanned documents (migration 0892): the background indexing pass reads clean-scan image files whose text row is unsupported or empty with OCR. Off by default.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('document_ocr_update', 'setting', 'documents.ocr_enabled', before,
    jsonb_build_object('enabled', p_on), btrim(p_reason));
  RETURN jsonb_build_object('enabled', p_on, 'version', v + 1, 'updated_at', now(), 'updated_by', public.app_actor());
END $$;

-- The status answer gains the switch (with its version for If-Match) and the OCR counts (additive keys).
CREATE OR REPLACE FUNCTION public.document_text_status_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'search index: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'indexed', (SELECT count(*) FROM public.document_texts WHERE status = 'done'),
    'empty', (SELECT count(*) FROM public.document_texts WHERE status = 'empty'),
    'unsupported', (SELECT count(*) FROM public.document_texts WHERE status = 'unsupported'),
    'too_large', (SELECT count(*) FROM public.document_texts WHERE status = 'too_large'),
    'failed', (SELECT count(*) FROM public.document_texts WHERE status = 'failed'),
    'pending', (SELECT count(*) FROM public.document_files f JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
                LEFT JOIN public.document_texts t ON t.file_id = f.id WHERE f.is_current AND f.storage_key IS NOT NULL AND t.file_id IS NULL),
    'last_extracted_at', (SELECT max(extracted_at) FROM public.document_texts),
    'ocr_enabled', coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'documents.ocr_enabled'), false),
    'ocr_version', coalesce((SELECT (s.value ->> 'version')::int FROM public.settings s WHERE s.key = 'documents.ocr_enabled'), 0),
    'ocr_done', (SELECT count(*) FROM public.document_texts WHERE ocr_at IS NOT NULL AND status = 'done'),
    'ocr_pending', (SELECT count(*) FROM public.document_files f JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
                    JOIN public.document_texts t ON t.file_id = f.id
                    WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
                      AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
                           OR (f.mime_type = 'application/pdf' AND t.status = 'empty'))));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_ocr_pending(integer)', 'document_ocr_put(uuid,text,text)', 'admin_save_document_ocr(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.document_ocr_pending(integer), public.document_ocr_put(uuid, text, text), public.admin_save_document_ocr(boolean,text,integer) TO pmis_app;
  END IF;
END $$;
