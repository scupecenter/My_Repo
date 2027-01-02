-- 202701021208_upload_ai_streaming_limits (ARCH46-24, contract 0.15.12624): upload and AI body memory protection joins files.limits.
-- Mirror: db/sql/202701021208_upload_ai_streaming_limits.sql (kept identical).
--
-- Why: every upload was buffered whole in process memory (up to 200 MB a file) and the AI image doors buffered up to
-- 56 MB of base64 JSON, with no bound on how many ran at once, so concurrent large requests could exhaust memory
-- and kill the process for everyone. Uploads now stream to a private temp file and then through the encrypted,
-- virus-scanned store; the numbers that bound them are settings an admin controls from Settings > Data > Files and
-- exports limits: upload_max_mb (global per-file cap, 0 removes it), upload_concurrent_max (0 removes it),
-- upload_inflight_max_mb (aggregate in-flight budget, 0 removes it), json_body_max_kb, ai_doc_json_max_mb,
-- ai_visual_json_max_mb and ai_concurrent_max (0 removes it). Removing a limit never switches a feature off.
-- Defaults are the numbers the code used before (200 MB, 100 KB, 15/56 MB) plus concurrency budgets normal work
-- never meets (8 uploads / 512 MB in flight, 4 large AI bodies), so nothing changes until an admin saves a value.
-- No table, no permission key, no role: the same two definer doors, the same admin.settings edit check, reason,
-- If-Match and one audit row file_limits_update. A PUT that omits the new keys keeps their saved values, so an
-- older client cannot silently reset them.

CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200, "upload_max_mb": 200, "upload_concurrent_max": 8, "upload_inflight_max_mb": 512, "json_body_max_kb": 100, "ai_doc_json_max_mb": 15, "ai_visual_json_max_mb": 56, "ai_concurrent_max": 4}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'files.limits';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_file_limits(p_limits jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
  all_keys text[] := ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows', 'upload_max_mb', 'upload_concurrent_max', 'upload_inflight_max_mb', 'json_body_max_kb', 'ai_doc_json_max_mb', 'ai_visual_json_max_mb', 'ai_concurrent_max'];
  required_keys text[] := ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows'];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('files.limits', '{}'::jsonb, 'Files and exports limits plus ARCH46-24 upload/AI memory-protection limits. Defaults are the former code values; 0 removes a limit without switching its feature off.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'files.limits' FOR UPDATE;
  cur := public.file_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_limits IS NULL OR jsonb_typeof(p_limits) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_limits) LOOP
      IF k <> ALL (all_keys) THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY all_keys LOOP
      lo := CASE k
        WHEN 'company_file_max_mb' THEN 1 WHEN 'media_export_max_items' THEN 10 WHEN 'presence_minutes' THEN 1
        WHEN 'finance_scan_max_rows' THEN 50 WHEN 'upload_max_mb' THEN 0 WHEN 'upload_concurrent_max' THEN 0
        WHEN 'upload_inflight_max_mb' THEN 0 WHEN 'json_body_max_kb' THEN 16 WHEN 'ai_doc_json_max_mb' THEN 1
        WHEN 'ai_visual_json_max_mb' THEN 1 ELSE 0 END;
      hi := CASE k
        WHEN 'company_file_max_mb' THEN 200 WHEN 'media_export_max_items' THEN 5000 WHEN 'presence_minutes' THEN 60
        WHEN 'finance_scan_max_rows' THEN 5000 WHEN 'upload_max_mb' THEN 1024 WHEN 'upload_concurrent_max' THEN 256
        WHEN 'upload_inflight_max_mb' THEN 8192 WHEN 'json_body_max_kb' THEN 1024 WHEN 'ai_doc_json_max_mb' THEN 128
        WHEN 'ai_visual_json_max_mb' THEN 256 ELSE 64 END;
      IF NOT (p_limits ? k) AND NOT (k = ANY (required_keys)) THEN
        clean := clean || jsonb_build_object(k, (cur ->> k)::int);
      ELSIF jsonb_typeof(p_limits -> k) IS DISTINCT FROM 'number' OR (p_limits ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_limits ->> k)::int NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', format('%s to %s.', lo, hi));
      ELSE
        clean := clean || jsonb_build_object(k, (p_limits ->> k)::int);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'files.limits';
  after := public.file_limits_json();
  PERFORM public.log_audit_write('file_limits_update', 'setting', 'files.limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['file_limits_json()', 'admin_save_file_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
