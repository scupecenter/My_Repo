-- 4873_org_time_zone (contract 0.15.4873, SET-PROP-1): the organisation time zone, one setting that an admin can see and change. The default is the zone used before.
-- Mirror: db/sql/4873_org_time_zone.sql (kept identical).
--
-- Why: the zone was the setting `calc.timezone` (migration 0017, default Africa/Tripoli), read by cal_today(), the daily job and the calendar functions, but no screen edited it, and
-- a few places in the API (insights day counts, the Library approval date, the log date filters, the "mute until" date, the nightly job timers, the photo EXIF clock) had the name
-- written into the code. Now every one of those reads one function, org_time_zone(), so a change moves them all together. The default is the same zone, so nothing shifts until a save.
-- Reuse: the `settings` table, the key `calc.timezone`, and the audited definer pattern of Settings > Data > Schedules (2772). No table, no policy, no permission key, no role.
--   1. org_time_zone(): the saved zone when it is a zone the database knows, else Africa/Tripoli. STABLE, definer (reads settings and pg_timezone_names), used inside queries.
--   2. org_time_zone_json(): the zone, the default, version (seconds of the last change, 0 when never changed), updated_at, updated_by.
--   3. admin_save_org_time_zone(zone, reason, version): admin.settings edit for all regions, a reason, If-Match; the zone must be in pg_timezone_names; one audit row `org_time_zone_update`.

CREATE OR REPLACE FUNCTION org_time_zone() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE z text;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT value #>> '{}' INTO z FROM public.settings WHERE key = 'calc.timezone';
  IF z IS NOT NULL AND EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = z) THEN RETURN z; END IF;
  RETURN 'Africa/Tripoli';
END
$$;

CREATE OR REPLACE FUNCTION org_time_zone_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  SELECT updated_at, updated_by INTO s FROM public.settings WHERE key = 'calc.timezone';
  RETURN jsonb_build_object(
    'time_zone', public.org_time_zone(),
    'default', 'Africa/Tripoli',
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_org_time_zone(p_zone text, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; z text := btrim(coalesce(p_zone, ''));
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calc.timezone', '"Africa/Tripoli"'::jsonb, 'Organisation time zone: "today" for SLA ages, the nightly job hours, and day counts and dates in the API. Default Africa/Tripoli.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calc.timezone' FOR UPDATE;
  cur := public.org_time_zone_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF z = '' OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = z) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/time_zone', 'invalid', 'A time zone name such as Africa/Tripoli.')));
  END IF;
  UPDATE public.settings SET value = to_jsonb(z), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calc.timezone';
  PERFORM public.log_audit_write('org_time_zone_update', 'setting', 'calc.timezone', jsonb_build_object('time_zone', cur ->> 'time_zone'), jsonb_build_object('time_zone', z), btrim(p_reason));
  RETURN public.org_time_zone_json();
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['org_time_zone()', 'org_time_zone_json()', 'admin_save_org_time_zone(text,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
