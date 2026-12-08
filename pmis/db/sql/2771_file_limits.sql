-- 2771_file_limits (contract 0.15.2771, settings review item 5): four numbers that sat in the code, now one setting with an editor. Existing values are the defaults.
-- Mirror: db/sql/2771_file_limits.sql (kept identical).
--
-- Why: an admin could not see or change the size of a company file, the size of a media export, how long a person counts as online, or how many rows a finance control lists.
-- The setting files.limits = {company_file_max_mb, media_export_max_items, presence_minutes, finance_scan_max_rows}. Each default is the number the code used before (25, 1000, 5, 200),
-- so nothing changes until an admin saves a value. Hard ceilings stay in the code and in the checks below (a file never exceeds 200 MB, the multipart parser stops there).
-- Reuse: the `settings` table and the audited definer pattern. The security-class limits stay where they are (Settings > Security > Limits, ops.limits); this setting holds no security limit.
-- No table, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of every settings door).
--   1. file_limits_json(): the setting merged over the defaults, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_file_limits(limits, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `file_limits_update`.

CREATE OR REPLACE FUNCTION file_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"company_file_max_mb": 25, "media_export_max_items": 1000, "presence_minutes": 5, "finance_scan_max_rows": 200}'::jsonb;
BEGIN
  -- grant-gate: a signed-in actor, or the API boot read (signed job context via = job, job_name = boot_config) that loads the limits before any session exists.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'boot_config') THEN
    RAISE EXCEPTION 'file_limits_json: sign in or boot context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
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
      IF k NOT IN ('company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['company_file_max_mb', 'media_export_max_items', 'presence_minutes', 'finance_scan_max_rows'] LOOP
      lo := CASE k WHEN 'company_file_max_mb' THEN 1 WHEN 'media_export_max_items' THEN 10 WHEN 'presence_minutes' THEN 1 ELSE 50 END;
      hi := CASE k WHEN 'company_file_max_mb' THEN 200 WHEN 'media_export_max_items' THEN 5000 WHEN 'presence_minutes' THEN 60 ELSE 5000 END;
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
