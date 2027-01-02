-- 202701021802_document_ocr_job_doors (follow-up of 892, WH-21; decided by Ahmed's standing rule 2026-12-08): the OCR index doors run only in a background job.
-- Mirror: apps/api/prisma/migrations/202701021802_document_ocr_job_doors/migration.sql (kept byte-identical).
--
-- document_ocr_put (892) is SECURITY DEFINER, rewrites document_texts and is executable by sham_app with no caller check, so any signed-in session could
-- replace the search-index text of a scanned file. document_ocr_pending (892) is a SECURITY DEFINER reader with no caller check: it returns stored file
-- names and keys past the caller's row-level security. Both now refuse a caller whose signed context (app_ctx(), set by app_begin) does not say
-- job_name document_text (the name family G's 9464_worker_doors_proof gates these two doors on, so either merge order agrees). The OCR pass
-- (DocumentTextService.ocrBatch) runs them inside a job transaction of that name. Same signatures, owners and grants (not touched).
-- The reader moves from LANGUAGE sql to plpgsql so it can raise; its result columns are unchanged. Tighten only.

CREATE OR REPLACE FUNCTION public.document_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text' THEN RAISE EXCEPTION 'document_ocr_pending: runs only as the document_text background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id
  WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
    AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
         OR (f.mime_type = 'application/pdf' AND t.status = 'empty'))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
END $$;

CREATE OR REPLACE FUNCTION public.document_ocr_put(p_file uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_norm text;
BEGIN
  -- grant-gate: signed job context. The OCR job is the only caller: app_ctx() (signed, set by app_begin) must name job_name document_text.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text' THEN RAISE EXCEPTION 'document_ocr_put: runs only as the document_text background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('done', 'empty') THEN RAISE EXCEPTION 'document_ocr_put: bad status'; END IF;
  v_norm := CASE WHEN p_status = 'done' THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  UPDATE public.document_texts
  SET status = p_status, text_norm = v_norm, chars = length(v_norm), extracted_at = now(), ocr_at = now()
  WHERE file_id = p_file;
  IF NOT FOUND THEN RAISE EXCEPTION 'document_ocr_put: unknown file'; END IF;
END $$;
