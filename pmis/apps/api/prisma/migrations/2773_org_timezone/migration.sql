-- 2773_org_timezone (contract 0.15.2773, settings review item 1): the organisation time zone gets an editor. No new key: the existing setting calc.timezone (migration 016, default Africa/Tripoli) is used.
-- Mirror: db/sql/2773_org_timezone.sql (kept identical).
--
-- Why: calc.timezone already decides today (cal_today), the business date of a timestamp (cal_local_date), the daily job and every SQL date rule, but an admin could only read it
-- (GET /settings/registry). The code also repeated 'Africa/Tripoli' in the API and the web app. This migration adds the audited way to change it; the code now reads the same setting.
-- No table, no new setting key, no permission key, no role. Two functions, owner pmis_definer, EXECUTE to pmis_app.
--   1. org_timezone_json(): any signed-in user. The zone (calc.timezone, or the default), the default, version (seconds of the last change, 0 when never changed) and updated_at.
--   2. admin_save_org_timezone(zone, reason, version): admin.settings edit for all regions, a reason, If-Match; the zone must be a name in pg_timezone_names; one audit row `org_timezone_update`.

CREATE OR REPLACE FUNCTION org_timezone_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'calc.timezone';
  RETURN jsonb_build_object(
    'timezone', coalesce(s.value #>> '{}', 'Africa/Tripoli'),
    'default', 'Africa/Tripoli',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_org_timezone(p_zone text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; z text := btrim(coalesce(p_zone, ''));
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF z = '' OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names n WHERE n.name = z) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/timezone', 'invalid', 'A time zone name such as Africa/Tripoli.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calc.timezone', '"Africa/Tripoli"'::jsonb, 'Time zone of "today" for SLA ages and effective dates.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calc.timezone' FOR UPDATE;
  cur := public.org_timezone_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = to_jsonb(z), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calc.timezone';
  PERFORM public.log_audit_write('org_timezone_update', 'setting', 'calc.timezone', jsonb_build_object('timezone', cur ->> 'timezone'), jsonb_build_object('timezone', z), btrim(p_reason));
  RETURN public.org_timezone_json();
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['org_timezone_json()', 'admin_save_org_timezone(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
