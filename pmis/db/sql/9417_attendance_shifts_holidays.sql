-- 9417_attendance_shifts_holidays (M8 Attendance shifts and the holiday calendar, contract 0.15.9417). Spec: docs/plans/specs/m8-attendance-shifts-holidays.md.
-- Mirror: db/sql/9417_attendance_shifts_holidays.sql (kept byte-identical). Follows M4 (9416). No new table, no new permission key, no table grant.
--
-- WHAT. (1) Shifts get a name (EN and AR) and can be ASSIGNED to a person (setting attendance.config `shift_assign` {user: shift code}); a punch takes the assigned shift, else the
--   nearest start as before. (2) The holiday calendar is the default work calendar that already exists (holidays: national and religious days, EN and AR, managed in Settings > Calendar);
--   attendance reads it, it does not copy it. The daily report names the holiday (EN, AR, kind), says weekend, and lists the people with an assigned shift and no punch on a working day.
--   Setting `holiday_clock_in` allow|flag (default allow): with flag, a punch on a holiday appears in the exceptions queue (reason on_holiday). Nothing is refused.
-- Functions are replaced as whole bodies of the current M4 functions (same names, same signatures, including the off-site and offline punch extras), so their grants stay.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION attendance_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "enabled": false, "clock_in_enabled": true, "clock_out_enabled": true, "radius_m": 50, "site_radius": {}, "beyond_radius": "refuse", "off_site_clock_enabled": false, "off_site_approval": false, "off_site_reason_required": true, "accuracy_floor_m": 100, "offline_queue_enabled": true, "offline_max_age_hours": 72, "captured_at_future_tolerance_min": 5, "notifications_enabled": true, "notify_approver_on_off_site": true, "notify_employee_on_decision": true, "audit_enabled": true, "shifts": [{"code": "day", "start": "08:00", "end": "16:00", "grace_min": 15}], "shift_assign": {}, "holiday_clock_in": "allow"}'::jsonb
         || coalesce((SELECT value FROM public.settings WHERE key = 'attendance.config'), '{}'::jsonb) $$;

-- The shift of a punch: the shift assigned to the person (setting shift_assign), else the shift whose start is nearest to the clock-in time.
CREATE OR REPLACE FUNCTION attendance_pick_shift(p_user uuid, p_lt time) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_cfg(); a text := cfg -> 'shift_assign' ->> p_user::text; sh jsonb; best text; bestd integer := 100000; d integer;
BEGIN
  IF a IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(cfg -> 'shifts') s WHERE s ->> 'code' = a) THEN RETURN a; END IF;
  FOR sh IN SELECT x FROM jsonb_array_elements(cfg -> 'shifts') x LOOP
    d := abs(extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer - (extract(hour FROM p_lt)::integer * 60 + extract(minute FROM p_lt)::integer));
    IF d < bestd THEN bestd := d; best := sh ->> 'code'; END IF;
  END LOOP;
  RETURN best;
END $$;

CREATE OR REPLACE FUNCTION attendance_config_set(p_cfg jsonb, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE bef jsonb; c jsonb; k text; v text; sh jsonb; shifts jsonb := '[]'::jsonb; sa jsonb := '{}'::jsonb; nm text; nma text; sr jsonb := '{}'::jsonb; n integer; seen text[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at) VALUES ('attendance.config', '{"version": 0}'::jsonb, 'M4 Attendance', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'attendance.config' FOR UPDATE;
  bef := public.attendance_cfg();
  IF p_version IS NOT NULL AND p_version <> (bef ->> 'version')::integer THEN RAISE EXCEPTION 'precondition_failed' USING ERRCODE = '40001'; END IF;
  c := bef;
  IF jsonb_typeof(p_cfg) <> 'object' THEN RAISE EXCEPTION 'the setting must be an object' USING ERRCODE = 'check_violation'; END IF;
  IF p_cfg ? 'enabled' THEN
    IF jsonb_typeof(p_cfg -> 'enabled') <> 'boolean' THEN RAISE EXCEPTION 'enabled is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('enabled', p_cfg -> 'enabled');
  END IF;
  IF p_cfg ? 'off_site_approval' THEN
    IF jsonb_typeof(p_cfg -> 'off_site_approval') <> 'boolean' THEN RAISE EXCEPTION 'off_site_approval is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('off_site_approval', p_cfg -> 'off_site_approval');
  END IF;
  FOREACH k IN ARRAY ARRAY['clock_in_enabled', 'clock_out_enabled', 'off_site_clock_enabled', 'off_site_reason_required', 'offline_queue_enabled', 'notifications_enabled', 'notify_approver_on_off_site', 'notify_employee_on_decision'] LOOP
    IF p_cfg ? k THEN
      IF jsonb_typeof(p_cfg -> k) <> 'boolean' THEN RAISE EXCEPTION '% is true or false', k USING ERRCODE = 'check_violation'; END IF;
      c := c || jsonb_build_object(k, p_cfg -> k);
    END IF;
  END LOOP;
  IF p_cfg ? 'audit_enabled' AND (p_cfg -> 'audit_enabled') IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'audit_enabled stays on' USING ERRCODE = 'check_violation';
  END IF;
  IF p_cfg ? 'offline_max_age_hours' THEN
    n := CASE WHEN (p_cfg ->> 'offline_max_age_hours') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'offline_max_age_hours')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 168 THEN RAISE EXCEPTION 'offline_max_age_hours is 1 to 168' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('offline_max_age_hours', n);
  END IF;
  IF p_cfg ? 'captured_at_future_tolerance_min' THEN
    n := CASE WHEN (p_cfg ->> 'captured_at_future_tolerance_min') ~ '^[0-9]{1,2}$' THEN (p_cfg ->> 'captured_at_future_tolerance_min')::integer END;
    IF n IS NULL OR n NOT BETWEEN 0 AND 60 THEN RAISE EXCEPTION 'captured_at_future_tolerance_min is 0 to 60' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('captured_at_future_tolerance_min', n);
  END IF;
  IF p_cfg ? 'radius_m' THEN
    n := CASE WHEN (p_cfg ->> 'radius_m') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'radius_m')::integer END;
    IF n IS NULL OR n NOT BETWEEN 5 AND 5000 THEN RAISE EXCEPTION 'radius_m is 5 to 5000' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('radius_m', n);
  END IF;
  IF p_cfg ? 'accuracy_floor_m' THEN
    n := CASE WHEN (p_cfg ->> 'accuracy_floor_m') ~ '^[0-9]{1,4}$' THEN (p_cfg ->> 'accuracy_floor_m')::integer END;
    IF n IS NULL OR n NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'accuracy_floor_m is 5 to 1000' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('accuracy_floor_m', n);
  END IF;
  IF p_cfg ? 'beyond_radius' THEN
    IF (p_cfg ->> 'beyond_radius') NOT IN ('refuse', 'mark_off_site') THEN RAISE EXCEPTION 'beyond_radius is refuse or mark_off_site' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('beyond_radius', p_cfg ->> 'beyond_radius');
  END IF;
  IF p_cfg ? 'site_radius' THEN
    IF jsonb_typeof(p_cfg -> 'site_radius') <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_cfg -> 'site_radius')) > 2000 THEN RAISE EXCEPTION 'site_radius is a map of site to metres' USING ERRCODE = 'check_violation'; END IF;
    FOR k, v IN SELECT e.key, e.value #>> '{}' FROM jsonb_each(p_cfg -> 'site_radius') e LOOP
      IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = k::uuid) THEN RAISE EXCEPTION 'unknown site in site_radius' USING ERRCODE = 'check_violation'; END IF;
      IF v IS NULL OR v !~ '^[0-9]{1,4}$' OR v::integer NOT BETWEEN 5 AND 5000 THEN RAISE EXCEPTION 'a site radius is 5 to 5000' USING ERRCODE = 'check_violation'; END IF;
      sr := sr || jsonb_build_object(k, v::integer);
    END LOOP;
    c := c || jsonb_build_object('site_radius', sr);
  END IF;
  IF p_cfg ? 'shifts' THEN
    IF jsonb_typeof(p_cfg -> 'shifts') <> 'array' OR jsonb_array_length(p_cfg -> 'shifts') NOT BETWEEN 1 AND 6 THEN RAISE EXCEPTION 'shifts is a list of 1 to 6' USING ERRCODE = 'check_violation'; END IF;
    FOR sh IN SELECT x FROM jsonb_array_elements(p_cfg -> 'shifts') x LOOP
      IF jsonb_typeof(sh) <> 'object' OR coalesce(sh ->> 'code', '') !~ '^[a-z][a-z0-9_]{0,23}$' OR (sh ->> 'code') = ANY (seen)
         OR coalesce(sh ->> 'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' OR coalesce(sh ->> 'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
        RAISE EXCEPTION 'a shift needs a unique code and start and end as HH:MM' USING ERRCODE = 'check_violation';
      END IF;
      n := CASE WHEN NOT (sh ? 'grace_min') THEN 15 WHEN (sh ->> 'grace_min') ~ '^[0-9]{1,3}$' THEN (sh ->> 'grace_min')::integer END;
      IF n IS NULL OR n NOT BETWEEN 0 AND 120 THEN RAISE EXCEPTION 'grace_min is 0 to 120' USING ERRCODE = 'check_violation'; END IF;
      seen := seen || (sh ->> 'code');
      nm := nullif(btrim(coalesce(sh ->> 'name_en', '')), ''); nma := nullif(btrim(coalesce(sh ->> 'name_ar', '')), '');
      IF char_length(coalesce(nm, '')) > 60 OR char_length(coalesce(nma, '')) > 60 THEN RAISE EXCEPTION 'a shift name is at most 60 characters' USING ERRCODE = 'check_violation'; END IF;
      shifts := shifts || jsonb_build_array(jsonb_build_object('code', sh ->> 'code', 'start', sh ->> 'start', 'end', sh ->> 'end', 'grace_min', n, 'name_en', nm, 'name_ar', nma));
    END LOOP;
    c := c || jsonb_build_object('shifts', shifts);
  END IF;
  IF p_cfg ? 'holiday_clock_in' THEN
    IF (p_cfg ->> 'holiday_clock_in') NOT IN ('allow', 'flag') THEN RAISE EXCEPTION 'holiday_clock_in is allow or flag' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('holiday_clock_in', p_cfg ->> 'holiday_clock_in');
  END IF;
  IF p_cfg ? 'shift_assign' THEN
    IF jsonb_typeof(p_cfg -> 'shift_assign') <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(p_cfg -> 'shift_assign')) > 2000 THEN RAISE EXCEPTION 'shift_assign is a map of person to shift code' USING ERRCODE = 'check_violation'; END IF;
    FOR k, v IN SELECT e.key, e.value #>> '{}' FROM jsonb_each(p_cfg -> 'shift_assign') e LOOP
      IF k !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = k::uuid) THEN RAISE EXCEPTION 'unknown person in shift_assign' USING ERRCODE = 'check_violation'; END IF;
      IF v IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(c -> 'shifts') s WHERE s ->> 'code' = v) THEN RAISE EXCEPTION 'shift_assign names a shift that does not exist' USING ERRCODE = 'check_violation'; END IF;
      sa := sa || jsonb_build_object(k, v);
    END LOOP;
    c := c || jsonb_build_object('shift_assign', sa);
  ELSIF p_cfg ? 'shifts' THEN
    -- a shift that was removed cannot stay assigned
    SELECT coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) INTO sa FROM jsonb_each(c -> 'shift_assign') e WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(c -> 'shifts') s WHERE s ->> 'code' = e.value #>> '{}');
    c := c || jsonb_build_object('shift_assign', sa);
  END IF;
  c := c || jsonb_build_object('version', (bef ->> 'version')::integer + 1);
  UPDATE public.settings SET value = c, updated_at = now() WHERE key = 'attendance.config';
  PERFORM public.log_audit_write('attendance_config_update', 'setting', 'attendance.config', bef, c, p_reason);
  RETURN c;
END $$;

CREATE OR REPLACE FUNCTION attendance_clock_in(p_site uuid, p_lat numeric, p_lon numeric, p_accuracy_m numeric, p_reason text DEFAULT NULL, p_captured_at timestamptz DEFAULT NULL, p_client_action_id text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); cfg jsonb := public.attendance_cfg(); st record; rad integer; dist integer; ons boolean; task uuid; sh jsonb; best text; bestd integer := 100000; d integer;
        lt time; rec public.attendance_entries; eff timestamptz; eff_date date; rsn text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF me IS NULL THEN PERFORM public.wf_err('action_forbidden', '{}'::jsonb); END IF;
  -- Idempotent replay (offline queue retry after a lost answer): return the first punch, never create a second one.
  IF p_client_action_id IS NOT NULL THEN
    SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
    IF FOUND THEN
      IF rec.site_id IS DISTINCT FROM p_site THEN PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This client action id was already used for another site.')); END IF;
      RETURN public.attendance_entry_json(rec);
    END IF;
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) OR NOT coalesce((cfg ->> 'clock_in_enabled')::boolean, true) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Attendance is switched off.')); END IF;
  eff := public.attendance_punch_time(cfg, p_captured_at, p_client_action_id, rsn);
  eff_date := (eff AT TIME ZONE public.attendance_tz())::date;
  IF p_lat IS NULL OR p_lon IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lon NOT BETWEEN -180 AND 180 OR p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The position is not valid.', 'errors', jsonb_build_array(jsonb_build_object('path', '/latitude', 'code', 'invalid', 'message', 'A latitude, longitude and accuracy are needed.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.attendance_entries e WHERE e.user_id = me AND e.out_at IS NULL) THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
  END IF;
  IF p_site IS NULL THEN
    -- Clock-in from another place: its own switch (default off), a reason always, and always an admin decision.
    IF NOT coalesce((cfg ->> 'off_site_clock_enabled')::boolean, false) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Clocking in from another place is switched off. Choose a site.',
        'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'off_site_disabled', 'message', 'Choose a site, or ask an admin to turn on clock-in from another place.'))));
    END IF;
    IF rsn IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason is required to clock in from another place.', 'errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'reason_required', 'message', 'Say why you are clocking in from another place.'))));
    END IF;
    IF p_accuracy_m > (cfg ->> 'accuracy_floor_m')::numeric THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The GPS reading is not accurate enough.', 'errors', jsonb_build_array(jsonb_build_object('path', '/accuracy_m', 'code', 'accuracy_too_low', 'message', 'Move to open sky and try again. Needed: ' || (cfg ->> 'accuracy_floor_m') || ' m or better.'))));
    END IF;
    rad := coalesce((cfg ->> 'radius_m')::integer, 50);
    lt := (eff AT TIME ZONE public.attendance_tz())::time;
    best := public.attendance_pick_shift(me, lt);
    BEGIN
      INSERT INTO public.attendance_entries (user_id, site_id, task_id, shift_code, local_date, in_at, in_lat, in_lon, in_accuracy_m, in_distance_m, in_radius_m, in_on_site, in_reason, in_captured_at, in_client_action_id, approval)
      VALUES (me, NULL, NULL, best, eff_date, eff, p_lat, p_lon, p_accuracy_m, NULL, rad, false, rsn, p_captured_at, p_client_action_id, 'pending')
      RETURNING * INTO rec;
    EXCEPTION WHEN unique_violation THEN
      IF p_client_action_id IS NOT NULL THEN
        SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
        IF FOUND THEN RETURN public.attendance_entry_json(rec); END IF;
      END IF;
      PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
    END;
    PERFORM public.log_audit_write('attendance_clock_in', 'attendance_entry', rec.id::text, '{}'::jsonb, public.attendance_entry_json(rec), rsn);
    IF coalesce((cfg ->> 'notify_approver_on_off_site')::boolean, true) THEN
      PERFORM public.attendance_notify(cfg, 'approval_due', rec.id, ARRAY(SELECT public.notify_admin_ids()), 'Off-site attendance punch waiting for approval');
    END IF;
    RETURN public.attendance_entry_json(rec);
  END IF;
  SELECT s.id, s.latitude, s.longitude INTO st FROM public.sites s WHERE s.id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist.')); END IF;
  SELECT t.id INTO task FROM public.task_instances t
   WHERE t.site_id = p_site AND t.state IN ('open', 'entry', 'in_review', 'in_approval')
     AND t.planned_start <= eff_date AND t.planned_date >= eff_date
     AND (t.ball_in_court_user_id = me
          OR EXISTS (SELECT 1 FROM public.task_level_voters v WHERE v.task_id = t.id AND v.level = t.current_level AND v.round = t.level_round AND v.user_id = me AND v.voted_at IS NULL))
   ORDER BY t.due_date NULLS LAST, t.id LIMIT 1;
  IF task IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'You can clock in only on a day inside the plan of an open task at this site.',
      'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'outside_plan', 'message', 'No open task of yours at this site is planned for today.'))));
  END IF;
  IF st.latitude IS NULL OR st.longitude IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The site has no coordinates yet.', 'errors', jsonb_build_array(jsonb_build_object('path', '/site_id', 'code', 'site_without_coordinates', 'message', 'Ask an admin to set the site position.'))));
  END IF;
  IF p_accuracy_m > (cfg ->> 'accuracy_floor_m')::numeric THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The GPS reading is not accurate enough.', 'errors', jsonb_build_array(jsonb_build_object('path', '/accuracy_m', 'code', 'accuracy_too_low', 'message', 'Move to open sky and try again. Needed: ' || (cfg ->> 'accuracy_floor_m') || ' m or better.'))));
  END IF;
  rad := public.attendance_site_radius(p_site);
  dist := public.attendance_distance_m(st.latitude, st.longitude, p_lat, p_lon);
  ons := dist <= rad;
  IF NOT ons AND coalesce((cfg ->> 'off_site_reason_required')::boolean, true) AND rsn IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A reason is required to clock away from the site.', 'errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'reason_required', 'message', 'Say why you are clocking away from the site.'))));
  END IF;
  IF NOT ons AND (cfg ->> 'beyond_radius') = 'refuse' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Out of range.', 'errors', jsonb_build_array(jsonb_build_object('path', '/latitude', 'code', 'outside_radius', 'message', 'Out of range: ' || dist || ' m from the site. Allowed: ' || rad || ' m.'))));
  END IF;
  lt := (eff AT TIME ZONE public.attendance_tz())::time;
  best := public.attendance_pick_shift(me, lt);
  BEGIN
    INSERT INTO public.attendance_entries (user_id, site_id, task_id, shift_code, local_date, in_at, in_lat, in_lon, in_accuracy_m, in_distance_m, in_radius_m, in_on_site, in_reason, in_captured_at, in_client_action_id, approval)
    VALUES (me, p_site, task, best, eff_date, eff, p_lat, p_lon, p_accuracy_m, dist, rad, ons, rsn, p_captured_at, p_client_action_id,
            CASE WHEN ons THEN 'none' WHEN coalesce((cfg ->> 'off_site_approval')::boolean, false) THEN 'pending' ELSE 'none' END)
    RETURNING * INTO rec;
  EXCEPTION WHEN unique_violation THEN
    -- A concurrent replay of the same client action wins the race; return its punch.
    IF p_client_action_id IS NOT NULL THEN
      SELECT * INTO rec FROM public.attendance_entries e WHERE e.user_id = me AND e.in_client_action_id = p_client_action_id;
      IF FOUND THEN RETURN public.attendance_entry_json(rec); END IF;
    END IF;
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'You are clocked in already. Clock out first.'));
  END;
  PERFORM public.log_audit_write('attendance_clock_in', 'attendance_entry', rec.id::text, '{}'::jsonb, public.attendance_entry_json(rec), coalesce(rsn, 'GPS clock-in'));
  IF rec.approval = 'pending' AND coalesce((cfg ->> 'notify_approver_on_off_site')::boolean, true) THEN
    PERFORM public.attendance_notify(cfg, 'approval_due', rec.id, ARRAY(SELECT public.notify_admin_ids()), 'Off-site attendance punch waiting for approval');
  END IF;
  RETURN public.attendance_entry_json(rec);
END $$;

CREATE OR REPLACE FUNCTION attendance_daily(p_date date, p_site uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.attendance_cfg(); tz text := public.attendance_tz(); hol text; hol_ar text; hol_kind text; rows jsonb; regs integer[]; missing jsonb := NULL; workday boolean;
BEGIN
  regs := public.attendance_read_scope();
  IF p_date IS NULL THEN RAISE EXCEPTION 'date is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT h.name, h.name_ar, h.kind INTO hol, hol_ar, hol_kind FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = p_date ORDER BY h.id LIMIT 1;
  workday := public.cal_is_workday(p_date);
  SELECT coalesce(jsonb_agg(r.j ORDER BY r.nm, r.ts), '[]'::jsonb) INTO rows FROM (
    SELECT u.display_name AS nm, e.in_at AS ts,
      public.attendance_entry_json(e) || jsonb_build_object('display_name', u.display_name, 'on_holiday', hol IS NOT NULL,
        'minutes', CASE WHEN e.out_at IS NULL THEN NULL ELSE round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60)::integer END,
        'late_min', coalesce((SELECT greatest(0, (extract(hour FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer * 60 + extract(minute FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer)
                              - (extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer) - (sh ->> 'grace_min')::integer)
                      FROM jsonb_array_elements(cfg -> 'shifts') sh WHERE sh ->> 'code' = e.shift_code), 0)) AS j
    FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
    WHERE e.local_date = p_date AND (p_site IS NULL OR e.site_id = p_site) AND (regs IS NULL OR st.region_id = ANY (regs))) r;
  -- People with an assigned shift and no punch on a working day (not a holiday, not a weekend, no recorded absence). Only the unrestricted reader sees it: a person has no region of their own.
  IF regs IS NULL AND workday AND hol IS NULL AND p_site IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'display_name', u.display_name, 'shift_code', a.value #>> '{}') ORDER BY u.display_name), '[]'::jsonb) INTO missing
      FROM jsonb_each(cfg -> 'shift_assign') a JOIN public.users u ON u.id = a.key::uuid
     WHERE NOT EXISTS (SELECT 1 FROM public.attendance_entries e WHERE e.user_id = u.id AND e.local_date = p_date)
       AND NOT EXISTS (SELECT 1 FROM public.absences ab WHERE ab.user_id = u.id AND p_date BETWEEN ab.from_date AND ab.to_date);
  END IF;
  RETURN jsonb_build_object('date', p_date, 'is_workday', workday, 'holiday', hol, 'holiday_ar', hol_ar, 'holiday_kind', hol_kind, 'weekend', NOT workday AND hol IS NULL, 'rows', rows, 'not_punched', missing);
END $$;

CREATE OR REPLACE FUNCTION attendance_exceptions(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; cfg jsonb := public.attendance_cfg(); tz text := public.attendance_tz(); today date := (now() AT TIME ZONE public.attendance_tz())::date;
BEGIN
  regs := public.attendance_read_scope();
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN RAISE EXCEPTION 'from and to are dates, at most 62 days apart' USING ERRCODE = 'check_violation'; END IF;
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'items', coalesce((
    SELECT jsonb_agg(public.attendance_entry_json(x.e) || jsonb_build_object('display_name', x.nm, 'late_min', x.late, 'reasons', x.reasons) ORDER BY (x.e).local_date DESC, x.nm)
    FROM (
      SELECT q.e, q.nm, q.late,
             array_remove(ARRAY[
               CASE WHEN (q.e).approval = 'pending' THEN 'pending_decision' END,
               CASE WHEN NOT (q.e).in_on_site OR (q.e).out_on_site IS FALSE THEN 'out_of_range' END,
               CASE WHEN (q.e).out_at IS NULL AND (q.e).local_date < today THEN 'missing_clock_out' END,
               CASE WHEN q.late > 0 THEN 'late' END,
               CASE WHEN q.absent THEN 'on_absence' END,
               CASE WHEN q.holiday AND (cfg ->> 'holiday_clock_in') = 'flag' THEN 'on_holiday' END], NULL) AS reasons
      FROM (
        SELECT e, u.display_name AS nm,
          coalesce((SELECT greatest(0, (extract(hour FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer * 60 + extract(minute FROM (coalesce(e.adj_in_at, e.in_at) AT TIME ZONE tz)::time)::integer)
                              - (extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer) - (sh ->> 'grace_min')::integer)
                    FROM jsonb_array_elements(cfg -> 'shifts') sh WHERE sh ->> 'code' = e.shift_code), 0) AS late,
          EXISTS (SELECT 1 FROM public.absences ab WHERE ab.user_id = e.user_id AND e.local_date BETWEEN ab.from_date AND ab.to_date) AS absent,
          EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = e.local_date) AS holiday
        FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
        WHERE e.local_date BETWEEN p_from AND p_to AND (regs IS NULL OR st.region_id = ANY (regs))
        LIMIT 5000) q
    ) x WHERE cardinality(x.reasons) > 0), '[]'::jsonb));
END $$;

-- The holiday calendar the attendance reports use (the default work calendar, managed in Settings > Calendar): one year, national and religious days, EN and AR.
CREATE OR REPLACE FUNCTION attendance_holidays(p_year integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.attendance_read_scope();
  IF p_year IS NULL OR p_year NOT BETWEEN 2000 AND 2100 THEN RAISE EXCEPTION 'year is 2000 to 2100' USING ERRCODE = 'check_violation'; END IF;
  RETURN jsonb_build_object('year', p_year, 'items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('date', h.date, 'name', h.name, 'name_ar', h.name_ar, 'kind', h.kind, 'tentative', h.tentative) ORDER BY h.date, h.id)
    FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date BETWEEN make_date(p_year, 1, 1) AND make_date(p_year, 12, 31)), '[]'::jsonb));
END $$;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['attendance_pick_shift(uuid,time)', 'attendance_holidays(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION attendance_holidays(integer) TO pmis_app; END IF;
  GRANT SELECT ON public.holidays, public.users, public.absences TO pmis_definer;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('attendance_shifts_holidays_applied', 'workflow', NULL, jsonb_build_object('attendance', 'shift names and assignment, holiday-aware daily report and exceptions'),
        'Attendance shifts can be assigned and named, and the reports use the holiday calendar (migration 9417, M8, contract 0.15.9417).');
