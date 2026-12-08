-- 9400: the comfort switches gain `totals_row` (the totals row of a table; the web switch exists since the Display extras card). Server side: comfort_defaults_value() reads it
-- (a missing key reads as on, so nothing changes until an admin switches it off) and admin_set_comfort_defaults() accepts it. The stored setting is not rewritten.
-- Same doors, same owner (pmis_definer), same EXECUTE grants as 0876 (pmis_app keeps comfort_defaults_state and admin_set_comfort_defaults). No table, no new grant, no permission key.
-- Mirror: db/sql/9400_comfort_totals_row.sql (kept identical to prisma/migrations/9400_comfort_totals_row/migration.sql).
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION comfort_defaults_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; k text; o jsonb := '{}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'ui.comfort_defaults';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  FOREACH k IN ARRAY ARRAY['copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'remember_scroll', 'totals_row'] LOOP
    o := o || jsonb_build_object(k, coalesce(NOT (jsonb_typeof(v -> k) = 'boolean' AND (v ->> k)::boolean = false), true));
  END LOOP;
  RETURN o;
END $$;

CREATE OR REPLACE FUNCTION admin_set_comfort_defaults(p_values jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb; k text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the comfort defaults.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' THEN PERFORM public.wfe_err1('/values', 'required', 'Send the switches as an object.'); END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    IF k NOT IN ('copy_link', 'skip_link', 'peek_keys', 'filter_folders', 'table_options', 'remember_scroll', 'totals_row') THEN PERFORM public.wfe_err1('/values/' || k, 'unknown_field', 'This switch does not exist.'); END IF;
    IF jsonb_typeof(p_values -> k) <> 'boolean' THEN PERFORM public.wfe_err1('/values/' || k, 'invalid', 'Use true or false.'); END IF;
  END LOOP;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('ui.comfort_defaults', '{"copy_link": true, "skip_link": true, "peek_keys": true, "filter_folders": true, "table_options": true, "remember_scroll": true, "totals_row": true}'::jsonb,
          '9400: admin default of the comfort switches. Changed only through admin_set_comfort_defaults.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'ui.comfort_defaults' FOR UPDATE;
  cur := public.comfort_defaults_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.comfort_defaults_value();
  clean := before || p_values;
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the defaults in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'ui.comfort_defaults';
  res := public.comfort_defaults_state();
  PERFORM public.log_audit_write('comfort_defaults_update', 'setting', 'ui.comfort_defaults', before, clean, btrim(p_reason));
  RETURN res;
END $$;

DO $$
BEGIN
  ALTER FUNCTION comfort_defaults_value() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_comfort_defaults(jsonb, text, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION comfort_defaults_value(), admin_set_comfort_defaults(jsonb, text, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION comfort_defaults_value(), admin_set_comfort_defaults(jsonb, text, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_comfort_defaults(jsonb, text, integer) TO pmis_app;
  END IF;
  IF position('totals_row' IN pg_get_functiondef('public.comfort_defaults_value()'::regprocedure)) = 0
     OR position('totals_row' IN pg_get_functiondef('public.admin_set_comfort_defaults(jsonb,text,integer)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '9400: the comfort functions do not carry totals_row';
  END IF;
END $$;
