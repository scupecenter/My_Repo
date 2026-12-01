-- 1473_dp_copy_previous (contract 0.15.1473, ENG-4): copy the previous working day's plan into a day as a reviewable draft. Off by default.
-- Mirror: db/sql/1473_dp_copy_previous.sql (kept identical).
--
-- Adds the setting daily_plan.copy_previous ({"enabled": false}) with a reader and a guarded writer, and the action dp_copy_previous. It changes no table, no role, no profile, no grant on
-- data and no row level security policy. The action is a plain new function that reuses the existing checks of the daily plan (dp_for_change: region scope, view right, version, locked day;
-- dp_require_entry: the same L1 right that adds a site), so nobody gains a right.
--   1. dp_copy_settings_json(): enabled, version (the seconds of the last change, 0 when never changed), updated_at, updated_by.
--   2. admin_save_dp_copy(enabled, reason, version): admin.settings edit for all regions, a reason, If-Match; one audit row `dp_copy_update`.
--   3. dp_copy_previous(region, date, version): needs the option on (409 `invalid_transition` while off). Takes the rows of the previous working day of the region (its frozen rows when that day
--      is locked, else its live rows) and adds the sites that are not yet in the target day as rows added by hand, with their Reason and Remark. The manual values of the columns are not copied
--      (they belong to the day they were set for). Sites already in the day, sites no longer active or moved to another region are skipped. One audit row `daily_plan.copied_previous`
--      with the count and the source date. Nothing is locked or sent: the rows are a draft that L1 reviews, changes or removes like any other row. Returns the plan of the day.

CREATE OR REPLACE FUNCTION dp_copy_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'daily_plan.copy_previous';
  RETURN jsonb_build_object(
    'enabled', coalesce((s.value ->> 'enabled')::boolean, false),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END,
    'updated_by', s.updated_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_dp_copy(p_enabled boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; before jsonb; after jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'invalid', 'On or off.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('daily_plan.copy_previous', '{"enabled": false}'::jsonb, 'ENG-4: copy the previous working day plan into a day (off by default).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'daily_plan.copy_previous' FOR UPDATE;
  cur := public.dp_copy_settings_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'daily_plan.copy_previous';
  after := public.dp_copy_settings_json();
  PERFORM public.log_audit_write('dp_copy_update', 'setting', 'daily_plan.copy_previous', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END
$$;

CREATE OR REPLACE FUNCTION dp_copy_previous(p_region integer, p_date date, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.daily_plans%ROWTYPE; existed boolean; src date; e jsonb; s public.sites%ROWTYPE; n integer := 0; skipped integer := 0; nr public.daily_plan_rows%ROWTYPE;
BEGIN
  IF NOT coalesce((public.dp_copy_settings_json() ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Copying the previous plan is switched off in Settings.'));
  END IF;
  existed := EXISTS (SELECT 1 FROM public.daily_plans WHERE region_id = p_region AND plan_date = p_date);
  p := public.dp_for_change(p_region, p_date, p_version);
  PERFORM public.dp_require_entry(p_region);
  src := public.cal_add_workdays(p_date, -1);
  FOR e IN SELECT x FROM jsonb_array_elements(public.dp_rows(p_region, src)) x LOOP
    SELECT * INTO s FROM public.sites WHERE id = (e ->> 'site_id')::uuid AND is_active AND region_id = p_region;
    IF s.id IS NULL
       OR EXISTS (SELECT 1 FROM public.dp_live_rows(p_region, p_date) l(rows), jsonb_array_elements(l.rows) y WHERE (y ->> 'site_id')::uuid = s.id)
       OR EXISTS (SELECT 1 FROM public.daily_plan_rows r WHERE r.plan_id = p.id AND r.site_id = s.id AND r.removed) THEN
      skipped := skipped + 1;
      CONTINUE;
    END IF;
    INSERT INTO public.daily_plan_rows (plan_id, region_id, site_id, origin, reason, remark, updated_by)
    VALUES (p.id, p_region, s.id, 'added', nullif(left(e ->> 'reason', 1000), ''), nullif(left(e ->> 'remark', 1000), ''), public.app_actor())
    ON CONFLICT (plan_id, site_id) DO NOTHING RETURNING * INTO nr;
    IF nr.id IS NOT NULL THEN n := n + 1; ELSE skipped := skipped + 1; END IF;
  END LOOP;
  IF n > 0 THEN PERFORM public.dp_touch(p.id, existed); END IF;
  PERFORM public.log_audit_write('daily_plan.copied_previous', 'daily_plan', p.id::text, NULL,
    jsonb_build_object('plan_date', p_date, 'source_date', src, 'copied', n, 'skipped', skipped), NULL, NULL, p_region);
  RETURN public.daily_plan_json(p_date, ARRAY[p_region]);
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dp_copy_settings_json()', 'admin_save_dp_copy(boolean,text,integer)', 'dp_copy_previous(integer,date,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
