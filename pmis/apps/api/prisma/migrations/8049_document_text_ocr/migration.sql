-- Migration 8049 (ENG-14, folded onto the OCR of 0892): the OCR options of scanned documents. Additive, no new table, no new policy.
-- Mirror: db/sql/8036_document_text_ocr.sql (kept identical to prisma/migrations/8036_document_text_ocr/migration.sql). Needs 0892.
--
-- Choice: main's OCR (0892: switch documents.ocr_enabled, document_ocr_pending, document_ocr_put, ocr_at) is the one OCR. This migration only adds the
-- ENG-14 extras on top of it, in the same setting row, so the version of the switch is the If-Match of the options too:
--   1. document_ocr_options(): langs (default eng+ara), max_pages (20), max_mb (15, the cap of 0892), batch (20, the batch of the index pass).
--   2. admin_save_document_ocr_options(patch, reason, version): System Admin only, a reason, If-Match, audited document_ocr_update. Validates every key.
--   3. admin_save_document_ocr (the on/off switch, patched in place, anchor-checked) keeps the options when the switch is turned on or off.
--   4. document_text_status_json (patched in place, anchor-checked) also answers ocr_options.
-- No new status, column or index: the 'ocr' and 'ocr_none' statuses of the first ENG-14 version are not carried; OCR text is status done with ocr_at set.

CREATE OR REPLACE FUNCTION public.document_ocr_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx() ->> 'via', '') <> 'job' THEN
    RAISE EXCEPTION 'document_ocr_options: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object(
    'langs', coalesce(nullif(v ->> 'langs', ''), 'eng+ara'),
    'max_pages', coalesce((v ->> 'max_pages')::int, 20),
    'max_mb', coalesce((v ->> 'max_mb')::int, 15),
    'batch', coalesce((v ->> 'batch')::int, 20))
  FROM (SELECT (SELECT s.value FROM public.settings s WHERE s.key = 'documents.ocr_enabled') AS v) x);
END
$$;

CREATE OR REPLACE FUNCTION public.admin_save_document_ocr_options(p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; nxt jsonb; k text; errs jsonb := '[]'::jsonb;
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
  IF p_patch ? 'langs' AND (jsonb_typeof(p_patch -> 'langs') <> 'string' OR length(p_patch ->> 'langs') > 80
       OR (p_patch ->> 'langs') !~ '^[a-z]{3}(_[a-z]{2,8})?(\+[a-z]{3}(_[a-z]{2,8})?)*$') THEN
    errs := errs || public.reg_err_item('/langs', 'invalid', 'Tesseract language codes joined by +, for example eng+ara.');
  END IF;
  IF p_patch ? 'max_pages' AND (jsonb_typeof(p_patch -> 'max_pages') <> 'number' OR (p_patch ->> 'max_pages') !~ '^[0-9]{1,3}$' OR (p_patch ->> 'max_pages')::int NOT BETWEEN 1 AND 100) THEN
    errs := errs || public.reg_err_item('/max_pages', 'invalid', 'A whole number from 1 to 100.');
  END IF;
  IF p_patch ? 'max_mb' AND (jsonb_typeof(p_patch -> 'max_mb') <> 'number' OR (p_patch ->> 'max_mb') !~ '^[0-9]{1,3}$' OR (p_patch ->> 'max_mb')::int NOT BETWEEN 1 AND 100) THEN
    errs := errs || public.reg_err_item('/max_mb', 'invalid', 'A whole number from 1 to 100.');
  END IF;
  IF p_patch ? 'batch' AND (jsonb_typeof(p_patch -> 'batch') <> 'number' OR (p_patch ->> 'batch') !~ '^[0-9]{1,2}$' OR (p_patch ->> 'batch')::int NOT BETWEEN 1 AND 20) THEN
    errs := errs || public.reg_err_item('/batch', 'invalid', 'A whole number from 1 to 20.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'documents.ocr_enabled' FOR UPDATE;
  SELECT value INTO cur FROM public.settings WHERE key = 'documents.ocr_enabled';
  v := coalesce((cur ->> 'version')::int, 0);
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.document_ocr_options();
  nxt := before || p_patch;
  IF nxt = before THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changes.')); END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('documents.ocr_enabled', jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false)) || nxt || jsonb_build_object('version', v + 1),
          'OCR of scanned documents (migration 0892, options 8049): the background indexing pass reads clean-scan image files whose text row is unsupported or empty with OCR. Off by default.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('document_ocr_update', 'setting', 'documents.ocr_enabled', before, nxt, btrim(p_reason));
  RETURN nxt || jsonb_build_object('enabled', coalesce((cur ->> 'enabled')::boolean, false), 'version', v + 1, 'updated_at', now(), 'updated_by', public.app_actor());
END $$;

-- 3. the switch keeps the options (patched in place; the anchor is the value it writes)
DO $$
DECLARE def text; a text := 'jsonb_build_object(''version'', v + 1, ''enabled'', p_on)';
BEGIN
  def := pg_get_functiondef('public.admin_save_document_ocr(boolean,text,integer)'::regprocedure);
  IF position('coalesce(cur, ''{}''::jsonb) ||' IN def) = 0 THEN
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'admin_save_document_ocr: an anchor was not found'; END IF;
    def := replace(def, a, 'coalesce(cur, ''{}''::jsonb) || ' || a);
    EXECUTE def;
  END IF;
END $$;

-- 4. the status answer gains the options (patched in place)
DO $$
DECLARE def text; a text := '''ocr_version'', coalesce(';
BEGIN
  def := pg_get_functiondef('public.document_text_status_json()'::regprocedure);
  IF position('''ocr_options''' IN def) = 0 THEN
    IF position(a IN def) = 0 THEN RAISE EXCEPTION 'document_text_status_json: an anchor was not found'; END IF;
    def := replace(def, a, '''ocr_options'', public.document_ocr_options(), ' || a);
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['document_ocr_options()', 'admin_save_document_ocr_options(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.document_ocr_options(), public.admin_save_document_ocr_options(jsonb, text, integer) TO pmis_app;
  END IF;
END $$;
