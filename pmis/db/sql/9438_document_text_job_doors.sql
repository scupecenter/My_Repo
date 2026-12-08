-- 9438_document_text_job_doors (follow-up of 254 and 1525, WH-21; decided by Ahmed's standing rule 2026-12-08): the search-index doors run only in a background job.
-- Mirror: apps/api/prisma/migrations/9438_document_text_job_doors/migration.sql (kept byte-identical).
--
-- document_text_put (254) is SECURITY DEFINER, writes document_texts and is executable by pmis_app with no caller check, so any signed-in session could
-- overwrite the search-index text of any file. document_text_pending, document_text_pending_generated and document_text_pending_templates (254, 1525)
-- are SECURITY DEFINER readers executable by pmis_app with no caller check: they return the stored file names and keys, and the HTML of generated forms and
-- form templates, past the caller's row-level security. The two put doors for generated forms and templates already carry this check (1525).
-- Each of the four now refuses a caller whose signed context (app_ctx(), set by app_begin) does not name its own job (document_text_index for the two file doors, document_text_index_library for the two library doors). The indexer (DocumentTextService) runs
-- them inside a job transaction. Same signatures, owners and grants (not touched); only the bodies gain the check. The three readers move from
-- LANGUAGE sql to plpgsql so they can raise; their result columns are unchanged. Tighten only.

CREATE OR REPLACE FUNCTION document_text_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index' THEN RAISE EXCEPTION 'document_text_pending: runs only as the document_text_index background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  LEFT JOIN public.document_texts t ON t.file_id = f.id
  WHERE f.is_current AND f.storage_key IS NOT NULL AND (t.file_id IS NULL OR (t.status = 'failed' AND t.extracted_at < now() - interval '1 day'))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
END $$;

CREATE OR REPLACE FUNCTION document_text_put(p_file uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_slot uuid; v_norm text;
BEGIN
  -- grant-gate: signed job context. The text index job is the only caller: app_ctx() (signed, set by app_begin) must name job_name document_text_index.
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index' THEN RAISE EXCEPTION 'document_text_put: runs only as the document_text_index background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('done', 'empty', 'unsupported', 'too_large', 'failed') THEN RAISE EXCEPTION 'document_text_put: bad status'; END IF;
  SELECT slot_id INTO v_slot FROM public.document_files WHERE id = p_file;
  IF v_slot IS NULL THEN RETURN; END IF;
  v_norm := CASE WHEN p_status = 'done' THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  INSERT INTO public.document_texts (file_id, slot_id, status, text_norm, chars, extracted_at)
  VALUES (p_file, v_slot, p_status, v_norm, length(v_norm), now())
  ON CONFLICT (file_id) DO UPDATE SET status = EXCLUDED.status, text_norm = EXCLUDED.text_norm, chars = EXCLUDED.chars, extracted_at = EXCLUDED.extracted_at;
END $$;

CREATE OR REPLACE FUNCTION document_text_pending_generated(p_limit integer)
RETURNS TABLE (generated_id uuid, html text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index_library' THEN RAISE EXCEPTION 'document_text_pending_generated: runs only as the document_text_index_library background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT g.id, g.html
  FROM public.library_generated_docs g
  LEFT JOIN public.document_texts t ON t.generated_id = g.id
  WHERE g.html IS NOT NULL AND (t.generated_id IS NULL OR (t.status = 'failed' AND t.extracted_at < now() - interval '1 day'))
  ORDER BY g.generated_at DESC LIMIT greatest(1, least(p_limit, 200));
END $$;

CREATE OR REPLACE FUNCTION document_text_pending_templates(p_limit integer)
RETURNS TABLE (template_id uuid, html text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'document_text_index_library' THEN RAISE EXCEPTION 'document_text_pending_templates: runs only as the document_text_index_library background job' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN QUERY
  SELECT mt.id, mt.html
  FROM public.library_form_templates mt
  LEFT JOIN public.document_texts t ON t.template_id = mt.id
  WHERE t.template_id IS NULL OR (t.status = 'failed' AND t.extracted_at < now() - interval '1 day')
  ORDER BY mt.created_at DESC LIMIT greatest(1, least(p_limit, 200));
END $$;
