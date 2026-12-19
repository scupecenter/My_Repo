-- 2773_warehouse_limits (contract 0.15.2774): the two warehouse list caps that sat in the code, now one setting with an editor. Existing values are the defaults.
-- Mirror: db/sql/2773_warehouse_limits.sql (kept identical).
--
-- Why: an admin could not see or change the row cap of the warehouse lists (the supplier returns, the supplier picker and the plan demand sites) or the row cap of the
-- materials flow. The setting warehouse.limits = {list_cap, flow_cap}. Each default is the number the code used before (500, 300), so nothing changes until an admin saves
-- a value. A capped list keeps answering `truncated` (0.15.2773) when the data has more than the cap.
-- Reuse: the `settings` table and the audited definer pattern. The security-class limits stay where they are (Settings > Security > Limits, ops.limits); this setting holds no security limit.
-- No table, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app (the pattern of every settings door).
--   1. warehouse_limits_json(): the setting merged over the defaults, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_warehouse_limits(limits, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `warehouse_limits_update`.

CREATE OR REPLACE FUNCTION warehouse_limits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"list_cap": 500, "flow_cap": 300}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'warehouse.limits';
  RETURN d || coalesce(s.value, '{}'::jsonb) || jsonb_build_object(
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_warehouse_limits(p_limits jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; v int; k text; lo int; hi int; clean jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('warehouse.limits', '{}'::jsonb, 'The row cap of the warehouse lists (supplier returns, supplier picker, plan demand sites) and of the materials flow. Defaults are the former code values.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'warehouse.limits' FOR UPDATE;
  cur := public.warehouse_limits_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_limits IS NULL OR jsonb_typeof(p_limits) <> 'object' THEN
    errs := errs || public.reg_err_item('/', 'invalid', 'An object.');
  ELSE
    FOR k IN SELECT jsonb_object_keys(p_limits) LOOP
      IF k NOT IN ('list_cap', 'flow_cap') THEN
        errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
      END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['list_cap', 'flow_cap'] LOOP
      lo := CASE k WHEN 'list_cap' THEN 50 ELSE 50 END;
      hi := CASE k WHEN 'list_cap' THEN 5000 ELSE 2000 END;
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
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'warehouse.limits';
  after := public.warehouse_limits_json();
  PERFORM public.log_audit_write('warehouse_limits_update', 'setting', 'warehouse.limits', before, after - 'version' - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['warehouse_limits_json()', 'admin_save_warehouse_limits(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
