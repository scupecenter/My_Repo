-- 5090_export_link_days (contract 0.15.2776, settings review item 6): the files and exports limits (files.limits, migration 2771) gain `export_link_days`, how many days a finished zip export stays available.
-- Mirror: db/sql/5090_export_link_days.sql (kept identical).
--
-- Why: the 7 days sat in doc_job_update (migration 037). The default stays 7, so nothing changes until an admin saves another number (1 to 90). The register import row cap and the media export size already have
-- their own settings (Security > Limits `register_import.max_rows`, and `media_export_max_items` in this card), so they are not repeated.
-- No table, no new setting key (the existing files.limits), no permission key, no role. Three functions are replaced whole (CREATE OR REPLACE keeps owner and grants of doc_job_update):
--   file_limits_json() and admin_save_file_limits() with the fifth number; doc_job_update() reads it instead of the literal 7 (all else unchanged).

CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200, "export_link_days": 7}'::jsonb;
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
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('files.limits', '{}'::jsonb, 'Settings review item 5: company file size, media export size, online presence minutes and the finance control row cap. Defaults are the former code values.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'files.limits' FOR UPDATE;
  cur := public.file_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_limits IS NULL OR jsonb_typeof(p_limits) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_limits) LOOP
      IF k NOT IN ('company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows', 'export_link_days') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows', 'export_link_days'] LOOP
      lo := CASE k WHEN 'company_file_max_mb' THEN 1 WHEN 'media_export_max_items' THEN 10 WHEN 'presence_minutes' THEN 1 WHEN 'export_link_days' THEN 1 ELSE 50 END;
      hi := CASE k WHEN 'company_file_max_mb' THEN 200 WHEN 'media_export_max_items' THEN 5000 WHEN 'presence_minutes' THEN 60 WHEN 'export_link_days' THEN 90 ELSE 5000 END;
      IF jsonb_typeof(p_limits -> k) IS DISTINCT FROM 'number' OR (p_limits ->> k) !~ '^[0-9]+$' THEN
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

CREATE OR REPLACE FUNCTION doc_job_update(p_job uuid, p_status text, p_progress numeric, p_files integer, p_size bigint, p_key text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('queued', 'running', 'done', 'failed') THEN RAISE EXCEPTION 'unknown job status' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.document_export_jobs SET status = p_status, progress = coalesce(p_progress, progress), file_count = coalesce(p_files, file_count),
    size_bytes = coalesce(p_size, size_bytes), storage_key = coalesce(p_key, storage_key), error = p_error,
    finished_at = CASE WHEN p_status IN ('done', 'failed') THEN now() ELSE finished_at END,
    expires_at = CASE WHEN p_status = 'done' THEN now() + make_interval(days => coalesce((public.file_limits_json() ->> 'export_link_days')::int, 7)) ELSE expires_at END
  WHERE id = p_job AND requested_by = public.app_actor();
  IF NOT FOUND THEN RAISE EXCEPTION 'job not found' USING ERRCODE = 'insufficient_privilege'; END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['file_limits_json()', 'admin_save_file_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
