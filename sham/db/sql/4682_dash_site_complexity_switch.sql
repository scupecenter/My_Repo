-- 4682_dash_site_complexity_switch (contract 0.15.4682, DAY1-16): the Settings switch for the site-complexity
-- weighting of 0593. Mirror: db/sql/4682_dash_site_complexity_switch.sql (kept byte-identical).
--
-- The key dashboard.site_complexity_weighting exists since 0593 (default true; false pins every site coefficient to 1,
-- exactly the previous behaviour) but only SQL could write it. This migration adds only a guarded reader and a guarded
-- writer, the same shape as the tab activities (1220) and the weekly snapshot day (0570). No new key, no table, no
-- change to the calculation.
--   1. dash_site_complexity_weighting_json(): enabled, version (seconds of the last change, 0 when never changed),
--      updated_at, updated_by.
--   2. admin_save_dash_site_complexity_weighting(enabled, reason, version): admin.settings edit for all regions, a
--      reason, If-Match, one audit row `dash_site_complexity_weighting_update` with before and after.

CREATE OR REPLACE FUNCTION dash_site_complexity_weighting_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'dashboard.site_complexity_weighting';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value #>> '{}')::boolean, true),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_dash_site_complexity_weighting(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'On or off.'))); END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('dashboard.site_complexity_weighting', 'true'::jsonb, 'Weigh the cross-site progress figures by the derived site-complexity coefficients (0593); off pins every coefficient to 1.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'dashboard.site_complexity_weighting' FOR UPDATE;
  cur := public.dash_site_complexity_weighting_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'dashboard.site_complexity_weighting';
  after := public.dash_site_complexity_weighting_json();
  PERFORM public.log_audit_write('dash_site_complexity_weighting_update', 'setting', 'dashboard.site_complexity_weighting', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dash_site_complexity_weighting_json()', 'admin_save_dash_site_complexity_weighting(boolean,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['dash_site_complexity_weighting_json()', 'admin_save_dash_site_complexity_weighting(boolean,text,integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
