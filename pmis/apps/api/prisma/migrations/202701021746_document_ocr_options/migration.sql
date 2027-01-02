-- Migration 1471 (ENG-14 on top of N-090, contract 0.15.1471): the OCR options of scanned documents. Additive. N-090 (migration 0892) stays as it is: the same
-- switch documents.ocr_enabled, the same pass, document_ocr_pending / document_ocr_put and admin_save_document_ocr(boolean, text, integer). What this adds:
--   1. the setting documents.ocr_options (own version for If-Match): {"langs": "ara+eng", "max_pages": 20, "max_mb": 15, "batch": 20, "version": n}. The defaults are what
--      the pass used before (both languages, 20 pages, 15 MB, 20 files per run), so nothing changes until a System Admin saves. document_ocr_config() reads switch and options.
--   2. admin_save_document_ocr_options(patch, reason, version): System Admin only, a reason, If-Match, audited (document_ocr_options_update). Languages are the ones whose
--      data ships with the package (eng, ara). Pages 1 to 100, size 1 to 100 MB, batch 1 to 20.
--   3. document_ocr_pending takes the size cap and also finds files by their name (an image or PDF without a useful content type). A file whose attempt is stamped
--      (ocr_at) is never selected again, as in 0892. A scanned PDF whose text row is 'unsupported' is read like an 'empty' one.
--   4. document_text_status_json keeps every field of 0892 and adds ocr_options and ocr_options_version.
-- No new table, no new row-level security, no new right on a table. Mirror: apps/api/prisma/migrations/202701021746_document_ocr_options/migration.sql (kept identical).

-- 1. the settings door: switch and options in one answer
CREATE OR REPLACE FUNCTION public.document_ocr_config_worker() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((e.value ->> 'enabled')::boolean, false),
    'langs', coalesce(nullif(o.value ->> 'langs', ''), 'ara+eng'),
    'max_pages', coalesce((o.value ->> 'max_pages')::int, 20),
    'max_mb', coalesce((o.value ->> 'max_mb')::int, 15),
    'batch', coalesce((o.value ->> 'batch')::int, 20),
    'options_version', coalesce((o.value ->> 'version')::int, 0))
  FROM (SELECT 1) x
  LEFT JOIN public.settings e ON e.key = 'documents.ocr_enabled'
  LEFT JOIN public.settings o ON o.key = 'documents.ocr_options'
$$;
-- The app-facing door: a signed-in person or a signed job. Internal callers use the worker above (not granted to app roles).
CREATE OR REPLACE FUNCTION document_ocr_config() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN public.document_ocr_config_worker();
END $$;


-- 2. the guarded writer of the options (0543 shape): System Admin, a reason, If-Match, audited
CREATE OR REPLACE FUNCTION public.admin_save_document_ocr_options(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; k text; v int; langs text; errs jsonb := '[]'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_actor_is_system_admin() THEN RAISE EXCEPTION 'OCR options: System Admin only' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' OR p_patch = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/', 'required', 'Send at least one option.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF k NOT IN ('langs', 'max_pages', 'max_mb', 'batch') THEN errs := errs || public.reg_err_item('/' || left(k, 40), 'unknown_field', 'This option does not exist.'); END IF;
  END LOOP;
  IF p_patch ? 'langs' THEN
    langs := p_patch ->> 'langs';
    IF jsonb_typeof(p_patch -> 'langs') <> 'string' OR langs !~ '^(ara|eng)(\+(ara|eng))?$' OR langs IN ('ara+ara', 'eng+eng') THEN
      errs := errs || public.reg_err_item('/langs', 'invalid', 'ara, eng, ara+eng or eng+ara (the languages that ship with the package).');
    END IF;
  END IF;
  IF p_patch ? 'max_pages' AND (jsonb_typeof(p_patch -> 'max_pages') <> 'number' OR (p_patch ->> 'max_pages')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_pages')::numeric <> trunc((p_patch ->> 'max_pages')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_pages', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'max_mb' AND (jsonb_typeof(p_patch -> 'max_mb') <> 'number' OR (p_patch ->> 'max_mb')::numeric NOT BETWEEN 1 AND 100 OR (p_patch ->> 'max_mb')::numeric <> trunc((p_patch ->> 'max_mb')::numeric)) THEN
    errs := errs || public.reg_err_item('/max_mb', 'out_of_range', 'A whole number from 1 to 100.'); END IF;
  IF p_patch ? 'batch' AND (jsonb_typeof(p_patch -> 'batch') <> 'number' OR (p_patch ->> 'batch')::numeric NOT BETWEEN 1 AND 20 OR (p_patch ->> 'batch')::numeric <> trunc((p_patch ->> 'batch')::numeric)) THEN
    errs := errs || public.reg_err_item('/batch', 'out_of_range', 'A whole number from 1 to 20.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.ocr_options' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'documents.ocr_options';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  cur := jsonb_build_object('langs', public.document_ocr_config_worker() -> 'langs', 'max_pages', public.document_ocr_config_worker() -> 'max_pages',
                            'max_mb', public.document_ocr_config_worker() -> 'max_mb', 'batch', public.document_ocr_config_worker() -> 'batch');
  nxt := cur || p_patch;
  IF nxt IS NOT DISTINCT FROM cur THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('documents.ocr_options', nxt || jsonb_build_object('version', v + 1),
          'OCR options of scanned documents (migration 1471): languages, pages per file, largest file and files per run of the pass that documents.ocr_enabled switches on.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('document_ocr_options_update', 'setting', 'documents.ocr_options', cur, nxt, btrim(p_reason));
  RETURN nxt || jsonb_build_object('version', v + 1, 'updated_at', now(), 'updated_by', public.app_actor());
END $$;

-- 3. the files to read: 0892's query with the size cap and the name match; ocr_at still stops a second attempt
CREATE OR REPLACE FUNCTION public.document_ocr_pending(p_limit integer)
RETURNS TABLE (file_id uuid, storage_key text, original_name text, mime_type text, size_bytes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT f.id, f.storage_key, f.original_name, f.mime_type, f.size_bytes
  FROM public.document_files f
  JOIN public.stored_object_meta m ON m.storage_key = f.storage_key AND m.scan_status = 'clean'
  JOIN public.document_texts t ON t.file_id = f.id
  WHERE f.is_current AND f.storage_key IS NOT NULL AND t.ocr_at IS NULL
    AND f.size_bytes <= (public.document_ocr_config_worker() ->> 'max_mb')::bigint * 1024 * 1024
    AND ((t.status IN ('unsupported', 'empty')
          AND (f.mime_type ILIKE 'image/%' OR lower(f.original_name) ~ '\.(png|jpe?g|tiff?|bmp)$')
          AND f.mime_type NOT IN ('image/svg+xml', 'image/gif', 'image/webp'))
         OR (t.status IN ('unsupported', 'empty') AND (f.mime_type = 'application/pdf' OR lower(f.original_name) ~ '\.pdf$')))
  ORDER BY f.uploaded_at DESC LIMIT greatest(1, least(p_limit, 200));
$$;

-- 4. the status answer: every field of 0892, plus the options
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
                      AND f.size_bytes <= (public.document_ocr_config_worker() ->> 'max_mb')::bigint * 1024 * 1024
                      AND ((t.status IN ('unsupported', 'empty')
                            AND (f.mime_type ILIKE 'image/%' OR lower(f.original_name) ~ '\.(png|jpe?g|tiff?|bmp)$')
                            AND f.mime_type NOT IN ('image/svg+xml', 'image/gif', 'image/webp'))
                           OR (t.status IN ('unsupported', 'empty') AND (f.mime_type = 'application/pdf' OR lower(f.original_name) ~ '\.pdf$')))),
    'ocr_options', jsonb_build_object('langs', public.document_ocr_config_worker() -> 'langs', 'max_pages', public.document_ocr_config_worker() -> 'max_pages',
                                       'max_mb', public.document_ocr_config_worker() -> 'max_mb', 'batch', public.document_ocr_config_worker() -> 'batch'),
    'ocr_options_version', (public.document_ocr_config_worker() ->> 'options_version')::int);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_ocr_config()', 'document_ocr_config_worker()', 'admin_save_document_ocr_options(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.document_ocr_config(), public.admin_save_document_ocr_options(jsonb, text, integer) TO sham_app;
  END IF;
END $$;
