-- 4132_workload_limits (contract 0.15.4132, links and relations gap 36): an optional limit per person on the workload view. 0 means no limit, which is the default.
-- Mirror: db/sql/4132_workload_limits.sql (kept identical).
--
-- Why: the workload view counted open and late tasks per person but had no number to compare them with, so an overloaded person looked like any other.
-- The setting workload.limits = {open_per_person, late_per_person}. 0 switches a limit off (default), so nothing changes until an admin saves a value. A person above a limit is marked on the view; nothing is blocked or moved.
-- Reuse: the `settings` table and the audited definer pattern. No table, no permission key, no role. Three functions, owner pmis_definer.
--   1. workload_limits_json(): internal helper (pmis_definer only, not pmis_app): the setting merged over the defaults, version, updated_at, updated_by.
--   1b. workload_limits_get(): the read door of GET /settings/workload-limits (admin.settings, EXECUTE to pmis_app). The boot and 30-second refresh of the cache reads the setting through calc_setting(), which needs no signed-in actor.
--   2. admin_save_workload_limits(limits, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `workload_limits_update`.

CREATE OR REPLACE FUNCTION workload_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"open_per_person": 0, "late_per_person": 0}'::jsonb;
BEGIN
  -- grant-gate: internal helper. EXECUTE is granted to pmis_definer only (not pmis_app); reached through workload_limits_get() and admin_save_workload_limits(), which check the caller.
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'workload.limits';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION workload_limits_get() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN public.workload_limits_json();
END
$$;

CREATE OR REPLACE FUNCTION admin_save_workload_limits(p_thresholds jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('workload.limits', '{}'::jsonb, 'Links and relations gap 36: the most open tasks and the most late tasks one person should hold on the workload view. 0 means no limit.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'workload.limits' FOR UPDATE;
  cur := public.workload_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_thresholds IS NULL OR jsonb_typeof(p_thresholds) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_thresholds) LOOP
      IF k NOT IN ('open_per_person', 'late_per_person') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['open_per_person', 'late_per_person'] LOOP
      lo := 0;
      hi := CASE k WHEN 'open_per_person' THEN 500 ELSE 200 END;
      IF jsonb_typeof(p_thresholds -> k) IS DISTINCT FROM 'number' OR (p_thresholds ->> k) !~ '^[0-9]+$' THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number.');
      ELSIF (p_thresholds ->> k)::int NOT BETWEEN lo AND hi THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', format('%s to %s.', lo, hi));
      ELSE
        clean := clean || jsonb_build_object(k, (p_thresholds ->> k)::int);
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'version' - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'workload.limits';
  after := public.workload_limits_json();
  PERFORM public.log_audit_write('workload_limits_update', 'setting', 'workload.limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['workload_limits_json()', 'workload_limits_get()', 'admin_save_workload_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.workload_limits_get(), public.admin_save_workload_limits(jsonb, text, integer) TO pmis_app;
    REVOKE EXECUTE ON FUNCTION public.workload_limits_json() FROM pmis_app;
  END IF;
END $$;
