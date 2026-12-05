-- 5068: the OCR settings union (ENG-14's configurability on N-090's engine). Additive: one setting key, two new door
-- functions, the replaced doors keep their shapes otherwise. No new table, no RLS change, no grant on a table.
--   1. document_texts.status also takes 'ocr' (text read from a scan; searchable like 'done') and 'ocr_none' (OCR ran and
--      read nothing, or could not run: not retried, ocr_at marks the attempt). The trigram index covers 'done' and 'ocr'.
--   2. document_ocr_put takes the two new statuses; 'ocr' text is normalised like 'done' text; it still stamps ocr_at.
--   3. The switch documents.ocr_enabled becomes the setting documents.ocr: {"enabled": bool, "langs": "eng+ara",
--      "max_pages": 20, "max_mb": 25, "batch": 20, "dpi": 200, "version": n}; an existing switch is carried over, then retired.
--      document_ocr_config() reads it (defaults when missing); admin_save_document_ocr saves a patch: System Admin only,
--      a reason, If-Match, audited. The boolean-only door admin_save_document_ocr(boolean,text,integer) is dropped.
--   4. document_ocr_pending also knows the filename extensions .pdf/.png/.jpg/.jpeg/.tif/.tiff/.bmp (a wrong mime type no
--      longer hides a scan); the size cap is applied by the reader, which marks an oversized file ocr_none, so it is not retried.
--   5. document_text_status_json reports ocr, ocr_none and ocr_pending counts and the OCR settings; 'indexed' still counts
--      'done' only. The ocr_enabled/ocr_version/ocr_done keys are gone with the retired switch.
-- Mirror: db/sql/5068_ocr_settings.sql (kept byte-identical).

-- 1. statuses and index
DO $$
BEGIN
  ALTER TABLE public.document_texts DROP CONSTRAINT IF EXISTS document_texts_status_check;
  ALTER TABLE public.document_texts ADD CONSTRAINT document_texts_status_check CHECK (status IN ('done', 'empty', 'unsupported', 'too_large', 'failed', 'ocr', 'ocr_none'));
END $$;
DROP INDEX IF EXISTS public.document_texts_trgm;
CREATE INDEX IF NOT EXISTS document_texts_trgm ON public.document_texts USING gin (text_norm gin_trgm_ops) WHERE status IN ('done', 'ocr');

-- 2. the writer: the new statuses, 'ocr' normalised like 'done', ocr_at still stamps the attempt
CREATE OR REPLACE FUNCTION public.document_ocr_put(p_file uuid, p_status text, p_text text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_norm text;
BEGIN
  IF p_status NOT IN ('done', 'empty', 'ocr', 'ocr_none') THEN RAISE EXCEPTION 'document_ocr_put: bad status'; END IF;
  v_norm := CASE WHEN p_status IN ('done', 'ocr') THEN left(public.search_norm(coalesce(p_text, '')), 200000) ELSE '' END;
  UPDATE public.document_texts
  SET status = p_status, text_norm = v_norm, chars = length(v_norm), extracted_at = now(), ocr_at = now()
  WHERE file_id = p_file;
  IF NOT FOUND THEN RAISE EXCEPTION 'document_ocr_put: unknown file'; END IF;
END $$;

-- 3. the setting: carry an existing switch over, then retire it and its boolean-only door
INSERT INTO public.settings (key, value, description, updated_by, updated_at)
SELECT 'documents.ocr',
       jsonb_build_object('version', 1, 'enabled', coalesce((s.value ->> 'enabled')::boolean, false)),
       'OCR of scanned documents (migration 5068): the background indexing pass reads clean-scan PDFs and images without a text layer into the search index. Off by default. Limits: languages, pages, size, batch, resolution.',
       s.updated_by, now()
FROM public.settings s WHERE s.key = 'documents.ocr_enabled'
ON CONFLICT (key) DO NOTHING;
DELETE FROM public.settings WHERE key = 'documents.ocr_enabled';
DROP FUNCTION IF EXISTS public.admin_save_document_ocr(boolean, text, integer);

CREATE OR REPLACE FUNCTION public.document_ocr_config() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'langs', coalesce(nullif(v ->> 'langs', ''), 'eng+ara'),
    'max_pages', coalesce((v ->> 'max_pages')::int, 20),
    'max_mb', coalesce((v ->> 'max_mb')::int, 25),
    'batch', coalesce((v ->> 'batch')::int, 20),
    'dpi', coalesce((v ->> 'dpi')::int, 200),
    'version', coalesce((v ->> 'version')::int, 0),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'documents.ocr'),
    'updated_by', (SELECT s.updated_by FROM public.settings s WHERE s.key = 'documents.ocr'))
  FROM (SELECT (SELECT s.value FROM public.settings s WHERE s.key = 'documents.ocr') AS v) x
$$;

CREATE OR REPLACE FUNCTION public.admin_save_document_ocr(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb := public.document_ocr_config(); nxt jsonb; k text; langs text; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'document OCR: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'required', 'Send at least one setting.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF k NOT IN ('enabled', 'langs', 'max_pages', 'max_mb', 'batch', 'dpi') THEN errs := errs || public.reg_err_item('/' || left(k, 40), 'unknown_field', 'This setting does not exist.'); END IF;
  END LOOP;
  IF p_patch ? 'enabled' AND jsonb_typeof(p_patch -> 'enabled') <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'langs' THEN
    langs := p_patch ->> 'langs';
    IF jsonb_typeof(p_patch -> 'langs') <> 'string' OR langs !~ '^[a-z][a-z_]{1,15}(\+[a-z][a-z_]{1,15}){0,3}$' THEN errs := errs || public.reg_err_item('/langs', 'invalid', 'Tesseract language codes joined by +, for example eng+ara.'); END IF;
  END IF;
  IF p_patch ? 'max_pages' AND (jsonb_typeof(p_patch -> 'max_pages') <> 'number' OR (p_patch ->> 'max_pages')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_pages')::numeric <> trunc((p_patch ->> 'max_pages')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_pages', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'max_mb' AND (jsonb_typeof(p_patch -> 'max_mb') <> 'number' OR (p_patch ->> 'max_mb')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_mb')::numeric <> trunc((p_patch ->> 'max_mb')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_mb', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'batch' AND (jsonb_typeof(p_patch -> 'batch') <> 'number' OR (p_patch ->> 'batch')::numeric NOT BETWEEN 1 AND 20 OR (p_patch ->> 'batch')::numeric <> trunc((p_patch ->> 'batch')::numeric)) THEN
    errs := errs || public.reg_err_item('/batch', 'out_of_range', 'A whole number from 1 to 20.'); END IF;
  IF p_patch ? 'dpi' AND (jsonb_typeof(p_patch -> 'dpi') <> 'number' OR (p_patch ->> 'dpi')::numeric NOT BETWEEN 100 AND 300 OR (p_patch ->> 'dpi')::numeric <> trunc((p_patch ->> 'dpi')::numeric)) THEN
    errs := errs || public.reg_err_item('/dpi', 'out_of_range', 'A whole number from 100 to 300.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.ocr' FOR UPDATE;
  cur := public.document_ocr_config();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::int THEN PERFORM public.wf_err('precondition_failed'); END IF;
  nxt := jsonb_build_object('enabled', cur -> 'enabled', 'langs', cur -> 'langs', 'max_pages', cur -> 'max_pages', 'max_mb', cur -> 'max_mb', 'batch', cur -> 'batch', 'dpi', cur -> 'dpi') || p_patch;
  IF (nxt - 'version') IS NOT DISTINCT FROM (cur - 'version' - 'updated_at' - 'updated_by') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.'));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('documents.ocr', nxt || jsonb_build_object('version', (cur ->> 'version')::int + 1),
          'OCR of scanned documents (migration 5068): the background indexing pass reads clean-scan PDFs and images without a text layer into the search index. Off by default. Limits: languages, pages, size, batch, resolution.', public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('document_ocr_update', 'setting', 'documents.ocr', cur - 'updated_at' - 'updated_by', nxt, btrim(p_reason));
  RETURN public.document_ocr_config();
END $$;

-- 4. the files to read: main's selection plus the filename-extension fallback (a wrong mime type no longer hides a scan)
CREATE OR REPLACE FUNCTION public.document_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id
  WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
    AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
         OR (f.mime_type = 'application/pdf' AND t.status = 'empty')
         OR (t.status IN ('unsupported', 'empty') AND lower(f.original_name) ~ '\.(pdf|png|jpe?g|tiff?|bmp)$'))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

-- 5. the status answer: the OCR counts and settings (the retired switch keys are gone)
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
    'ocr', (SELECT count(*) FROM public.document_texts WHERE status = 'ocr'),
    'ocr_none', (SELECT count(*) FROM public.document_texts WHERE status = 'ocr_none'),
    'ocr_pending', (SELECT count(*) FROM public.document_files f JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
                    JOIN public.document_texts t ON t.file_id = f.id
                    WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
                      AND ((f.mime_type ILIKE 'image/%' AND t.status IN ('unsupported', 'empty'))
                           OR (f.mime_type = 'application/pdf' AND t.status = 'empty')
                           OR (t.status IN ('unsupported', 'empty') AND lower(f.original_name) ~ '\.(pdf|png|jpe?g|tiff?|bmp)$'))),
    'ocr_settings', public.document_ocr_config());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_ocr_config()', 'admin_save_document_ocr(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.document_ocr_config(), public.admin_save_document_ocr(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
