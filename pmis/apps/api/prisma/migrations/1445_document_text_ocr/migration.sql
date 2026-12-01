-- Migration 1445 (ENG-14, approved by Ahmed 2026-12-01 17:15 EET: "OCR (tesseract ara+eng child processes with timeout/page/size caps, migration, settings)").
-- OCR of scanned documents, on the text index of 0255. Additive. OFF by default (setting documents.ocr). No new table, no new RLS policy, no new grant on a table.
--   1. document_texts.status also takes 'ocr' (text read from a scan; searchable like 'done') and 'ocr_none' (OCR ran and read nothing, or could not run: not retried).
--      The trigram index follows: it covers 'done' and 'ocr'.
--   2. document_text_put takes the two new statuses; 'ocr' text is normalised like 'done' text.
--   3. The setting documents.ocr: {"enabled": bool, "langs": "ara+eng", "max_pages": 20, "max_mb": 25, "batch": 5, "version": n}. document_ocr_config() reads it
--      (defaults when missing); admin_save_document_ocr saves it: System Admin only, reason, If-Match, audit.
--   4. document_text_ocr_pending(limit): current clean-scan files whose text row is 'empty' or 'unsupported' (a PDF without a text layer, an image), a PDF or an
--      image, within the size cap. It returns nothing while OCR is off.
--   5. document_text_status_json also reports ocr, ocr_none and ocr_pending and the OCR settings; 'indexed' still counts 'done' only.

-- 1. statuses and index
DO $$
BEGIN
  ALTER TABLE document_texts DROP CONSTRAINT IF EXISTS document_texts_status_check;
  ALTER TABLE document_texts ADD CONSTRAINT document_texts_status_check CHECK (status IN ('done', 'empty', 'unsupported', 'too_large', 'failed', 'ocr', 'ocr_none'));
END $$;
DROP INDEX IF EXISTS document_texts_trgm;
CREATE INDEX IF NOT EXISTS document_texts_trgm ON document_texts USING gin (text_norm gin_trgm_ops) WHERE status IN ('done', 'ocr');

-- 2. the writer, patched in place
DO $$
DECLARE def text; a1 text := '(''done'', ''empty'', ''unsupported'', ''too_large'', ''failed'')'; a2 text := 'CASE WHEN p_status = ''done'' THEN';
BEGIN
  def := pg_get_functiondef('public.document_text_put(uuid,text,text)'::regprocedure);
  IF position('''ocr_none''' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'document_text_put: an anchor was not found'; END IF;
    def := replace(def, a1, '(''done'', ''empty'', ''unsupported'', ''too_large'', ''failed'', ''ocr'', ''ocr_none'')');
    def := replace(def, a2, 'CASE WHEN p_status IN (''done'', ''ocr'') THEN');
    EXECUTE def;
  END IF;
END $$;

-- 3. the setting
CREATE OR REPLACE FUNCTION document_ocr_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'langs', coalesce(nullif(v ->> 'langs', ''), 'ara+eng'),
    'max_pages', coalesce((v ->> 'max_pages')::int, 20),
    'max_mb', coalesce((v ->> 'max_mb')::int, 25),
    'batch', coalesce((v ->> 'batch')::int, 5),
    'version', coalesce((v ->> 'version')::int, 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'documents.ocr'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'documents.ocr'))
  FROM (SELECT (SELECT s.value FROM public.settings s WHERE s.key = 'documents.ocr') AS v) x
$$;

CREATE OR REPLACE FUNCTION admin_save_document_ocr(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.document_ocr_config(); nxt jsonb; k text; langs text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'document OCR: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'required', 'Send at least one setting.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF k NOT IN ('enabled', 'langs', 'max_pages', 'max_mb', 'batch') THEN errs := errs || public.reg_err_item('/' || left(k, 40), 'unknown_field', 'This setting does not exist.'); END IF;
  END LOOP;
  IF p_patch ? 'enabled' AND jsonb_typeof(p_patch -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'langs' THEN
    langs := p_patch ->> 'langs';
    IF jsonb_typeof(p_patch -> 'langs') <> 'string' OR langs !~ '^[a-z][a-z_]{1,15}(\+[a-z][a-z_]{1,15}){0,3}$' THEN errs := errs || public.reg_err_item('/langs', 'invalid', 'Tesseract language codes joined by +, for example ara+eng.'); END IF;
  END IF;
  IF p_patch ? 'max_pages' AND (jsonb_typeof(p_patch -> 'max_pages') <> 'number' OR (p_patch ->> 'max_pages')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_pages')::numeric <> trunc((p_patch ->> 'max_pages')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_pages', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'max_mb' AND (jsonb_typeof(p_patch -> 'max_mb') <> 'number' OR (p_patch ->> 'max_mb')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_mb')::numeric <> trunc((p_patch ->> 'max_mb')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_mb', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'batch' AND (jsonb_typeof(p_patch -> 'batch') <> 'number' OR (p_patch ->> 'batch')::numeric NOT BETWEEN 1 AND 20 OR (p_patch ->> 'batch')::numeric <> trunc((p_patch ->> 'batch')::numeric)) THEN
    errs := errs || public.reg_err_item('/batch', 'out_of_range', 'A whole number from 1 to 20.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.ocr' FOR UPDATE;
  cur := public.document_ocr_config();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', cur -> 'enabled', 'langs', cur -> 'langs', 'max_pages', cur -> 'max_pages', 'max_mb', cur -> 'max_mb', 'batch', cur -> 'batch') || p_patch;
  IF (nxt - 'version') IS NOT DISTINCT FROM (cur - 'version' - 'updated_at' - 'updated_by') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('documents.ocr', nxt || jsonb_build_object('version', (cur ->> 'version')::int + 1),
          'OCR of scanned documents (migration 1445): tesseract reads clean-scan PDFs and images without a text layer into the search index. Off by default.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('document_ocr_update', 'setting', 'documents.ocr', cur - 'updated_at' - 'updated_by', nxt, btrim(p_reason));
  RETURN public.document_ocr_config();
END $$;

-- 4. the files to read
CREATE OR REPLACE FUNCTION document_text_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id AND t.status IN ('empty', 'unsupported')
  WHERE coalesce((public.document_ocr_config() ->> 'enabled')::boolean, false)
    AND f.is_current AND f.storage_key IS NOT NULL
    AND f.size_bytes <= (public.document_ocr_config() ->> 'max_mb')::bigint * 1024 * 1024
    AND (f.mime_type = 'application/pdf' OR f.mime_type LIKE 'image/%' OR lower(f.original_name) ~ '\.(pdf|png|jpe?g|tiff?|bmp)$')
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 50));
$$;

-- 5. the status panel
CREATE OR REPLACE FUNCTION document_text_status_json() RETURNS jsonb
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
    'ocr', (SELECT count(*) FROM public.document_texts WHERE status = 'ocr'),
    'ocr_none', (SELECT count(*) FROM public.document_texts WHERE status = 'ocr_none'),
    'ocr_pending', (SELECT count(*) FROM public.document_files f JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
                    JOIN public.document_texts t ON t.file_id = f.id AND t.status IN ('empty', 'unsupported')
                    WHERE f.is_current AND f.storage_key IS NOT NULL AND f.size_bytes <= (public.document_ocr_config() ->> 'max_mb')::bigint * 1024 * 1024
                      AND (f.mime_type = 'application/pdf' OR f.mime_type LIKE 'image/%' OR lower(f.original_name) ~ '\.(pdf|png|jpe?g|tiff?|bmp)$')),
    'ocr_settings', public.document_ocr_config());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_ocr_config()', 'admin_save_document_ocr(jsonb,text,integer)', 'document_text_ocr_pending(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION document_ocr_config(), admin_save_document_ocr(jsonb, text, integer), document_text_ocr_pending(integer) TO pmis_app;
  END IF;
END $$;
