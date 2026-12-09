-- 2778_job_late_after (contract 0.15.2778, settings review item 26): how long a scheduled job may go without a good run before the Schedules page calls it late.
-- Mirror: apps/api/prisma/migrations/2778_job_late_after/migration.sql (kept identical).
--
-- Why: the page showed when a job starts but never whether it did run. A job is late when its last run with outcome ok finished more than N hours ago. The setting
-- jobs.late_after = {daily, notification_policy, storage_purge, malware_rescan, integrity}, each a whole number of hours 1 to 168. Defaults: 26 for the four nightly jobs
-- (a day and two hours of slack), 3 for the hourly policy step. The check only reports; it sends nothing and stops nothing.
-- Reuse: the `settings` table (new key jobs.late_after, no table) and job_runs read through a definer function (job_runs itself stays closed to the app role).
-- No table, no permission key, no role. Three functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of job_hours_json in 2772).
--   1. job_late_after_json(): the setting merged over the defaults, version, updated_at, updated_by. Signed-in actor with admin.settings view.
--   2. admin_save_job_late_after(hours, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `job_late_after_update`.
--   3. job_late_status(): one row per job: last good run, last run and its outcome, hours since the last good run, the limit, and a state
--      (ok | late | never | switched_off). admin.settings view. A job switched off in job_registry is never late. A job with no good run yet is `never`, not late.

CREATE OR REPLACE FUNCTION job_late_after_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"daily": 26, "notification_policy": 3, "storage_purge": 26, "malware_rescan": 26, "integrity": 26}'::jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  PERFORM public.calc_require_admin('admin.settings', false);  -- admin.settings view, as the contract says
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'jobs.late_after';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_job_late_after(p_hours jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('jobs.late_after', '{}'::jsonb, 'Settings review item 26: hours without a good run after which a scheduled job is shown as late (1 to 168). Defaults 26 for the nightly jobs, 3 for the hourly policy step. Reports only.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'jobs.late_after' FOR UPDATE;
  cur := public.job_late_after_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_hours IS NULL OR jsonb_typeof(p_hours) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_hours) LOOP
      IF k NOT IN ('daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity'] LOOP
      IF jsonb_typeof(p_hours -> k) IS DISTINCT FROM 'number' OR (p_hours ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number of hours.');
      ELSIF (p_hours ->> k)::int NOT BETWEEN 1 AND 168 THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', '1 to 168.');
      ELSE
        clean := clean || jsonb_build_object(k, (p_hours ->> k)::int);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'jobs.late_after';
  after := public.job_late_after_json();
  PERFORM public.log_audit_write('job_late_after_update', 'setting', 'jobs.late_after', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION job_late_status() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE lim jsonb; out jsonb := '[]'::jsonb; c record; ok_at timestamptz; last_at timestamptz; last_out text; hrs numeric; lm int; st text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  lim := public.job_late_after_json();
  FOR c IN SELECT * FROM (VALUES ('daily', 'daily'), ('notification_policy', 'notification_policy'), ('storage_purge', 'storage_purge'),
                                 ('malware_rescan', 'malware_rescan'), ('integrity', 'audit_integrity_check')) AS t(code, run_name) LOOP
    SELECT max(j.finished_at) INTO ok_at FROM public.job_runs j WHERE j.name = c.run_name AND j.outcome = 'ok';
    SELECT j.started_at, j.outcome INTO last_at, last_out FROM public.job_runs j WHERE j.name = c.run_name ORDER BY j.started_at DESC, j.id DESC LIMIT 1;
    lm := (lim ->> c.code)::int;
    hrs := CASE WHEN ok_at IS NULL THEN NULL ELSE round(extract(epoch FROM (clock_timestamp() - ok_at)) / 3600, 1) END;
    st := CASE WHEN NOT public.job_enabled(c.code) THEN 'switched_off' WHEN ok_at IS NULL THEN 'never' WHEN hrs > lm THEN 'late' ELSE 'ok' END;
    out := out || jsonb_build_array(jsonb_build_object('code', c.code, 'state', st, 'late_after_hours', lm, 'hours_since_ok', hrs,
      'last_ok_at', ok_at, 'last_run_at', last_at, 'last_outcome', last_out));
  END LOOP;
  RETURN out;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['job_late_after_json()', 'admin_save_job_late_after(jsonb,text,integer)', 'job_late_status()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
