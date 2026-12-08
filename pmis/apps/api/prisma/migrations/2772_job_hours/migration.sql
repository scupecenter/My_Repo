-- 2772_job_hours (contract 0.15.2772, settings review item 3): the hour of each nightly job, now one setting, and a run-now door. Existing hours are the defaults.
-- Mirror: db/sql/2772_job_hours.sql (kept identical).
--
-- Why: the four nightly jobs ran at hours fixed in the code (daily 02, storage purge 03, malware rescan 04, log integrity check 03) and an admin could not change an hour
-- or run a job on demand except the integrity check. The setting jobs.hours = {daily, storage_purge, malware_rescan, integrity}, each a whole hour 0 to 23 in the organisation
-- time zone. Each default is the hour the code used before. Intervals (the hourly policy step) and the on/off switches stay where they are (code, and job_registry from 1097).
-- Reuse: the `settings` table and the audited definer pattern; job_registry and job_runs are not touched.
-- No table, no permission key, no role. Three functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of every settings door).
--   1. job_hours_json(): the setting merged over the defaults, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_job_hours(hours, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `job_hours_update`.
--   3. admin_audit_job_run_now(code, reason): admin.settings edit for all regions and a reason; writes the audit row `job_run_now` (the API then runs the job).

CREATE OR REPLACE FUNCTION job_hours_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"daily": 2, "storage_purge": 3, "malware_rescan": 4, "integrity": 3}'::jsonb;
BEGIN
  -- grant-gate: a signed-in actor, or the API boot read (signed job context via = job, job_name = boot_config) that loads the limits before any session exists.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'boot_config') THEN
    RAISE EXCEPTION 'job_hours_json: sign in or boot context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'jobs.hours';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_job_hours(p_hours jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('jobs.hours', '{}'::jsonb, 'Settings review item 3: the hour (0 to 23, organisation time zone) of the daily job, the storage purge, the malware rescan and the log integrity check. Defaults are the former code hours.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'jobs.hours' FOR UPDATE;
  cur := public.job_hours_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_hours) LOOP
      IF k NOT IN ('daily', 'storage_purge', 'malware_rescan', 'integrity') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['daily', 'storage_purge', 'malware_rescan', 'integrity'] LOOP
      IF jsonb_typeof(p_hours -> k) IS DISTINCT FROM 'number' OR (p_hours ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole hour.');
      ELSIF (p_hours ->> k)::int NOT BETWEEN 0 AND 23 THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', '0 to 23.');
      ELSE
        clean := clean || jsonb_build_object(k, (p_hours ->> k)::int);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'jobs.hours';
  after := public.job_hours_json();
  PERFORM public.log_audit_write('job_hours_update', 'setting', 'jobs.hours', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION admin_audit_job_run_now(p_code text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR p_code NOT IN ('daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'invalid', 'A job that can run now.')));
  END IF;
  PERFORM public.log_audit_write('job_run_now', 'setting', 'jobs.' || p_code, '{}'::jsonb, jsonb_build_object('job', p_code), btrim(p_reason));
  RETURN jsonb_build_object('job', p_code);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['job_hours_json()', 'admin_save_job_hours(jsonb,text,integer)', 'admin_audit_job_run_now(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
