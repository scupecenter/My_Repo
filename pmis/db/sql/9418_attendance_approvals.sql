-- 9418_attendance_approvals (M9 Attendance off-site approval workflow, contract 0.15.9418). Spec: docs/plans/specs/m9-attendance-approvals.md.
-- Mirror: db/sql/9418_attendance_approvals.sql (kept byte-identical). Follows M8 (9417) and M4 (9416). No new table, no new permission key.
--
-- WHAT. The decision itself exists since M4 (attendance_decide: admin.settings, a reason, audited, pending to approved or rejected, punches stay immutable),
-- and so do the notices (attendance_notify: approval_due to the approvers when a punch waits, system to the person on a decision). This adds the workflow around it:
--   (1) a queue of the punches waiting for a decision with their age and an overdue flag (setting approval_sla_hours, default 48, 1 to 720), and the decided ones for a date range;
--   (2) one decision for many punches at once (all or nothing, at most 50, one reason, one audit row each, through attendance_decide);
--   (3) setting approval_notify (default true) as one more gate on the existing attendance_notify helper, beside notifications_enabled and the
--       notify_approver_on_off_site / notify_employee_on_decision switches. No second notice path and no trigger: a failed notice never blocks a punch or a decision.
--   Nothing is auto-approved and nothing is auto-rejected: the queue only shows what is overdue.
-- attendance_cfg, attendance_config_set and attendance_notify are the current M8/M4 bodies with only the two settings above added, so their grants stay.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION attendance_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT '{"version": 0, "enabled": false, "clock_in_enabled": true, "clock_out_enabled": true, "radius_m": 50, "site_radius": {}, "beyond_radius": "refuse", "off_site_clock_enabled": false, "off_site_approval": false, "off_site_reason_required": true, "accuracy_floor_m": 100, "offline_queue_enabled": true, "offline_max_age_hours": 72, "captured_at_future_tolerance_min": 5, "notifications_enabled": true, "notify_approver_on_off_site": true, "notify_employee_on_decision": true, "audit_enabled": true, "shifts": [{"code": "day", "start": "08:00", "end": "16:00", "grace_min": 15}], "shift_assign": {}, "holiday_clock_in": "allow", "approval_sla_hours": 48, "approval_notify": true}'::jsonb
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
  IF p_cfg ? 'approval_sla_hours' THEN
    n := CASE WHEN (p_cfg ->> 'approval_sla_hours') ~ '^[0-9]{1,3}$' THEN (p_cfg ->> 'approval_sla_hours')::integer END;
    IF n IS NULL OR n NOT BETWEEN 1 AND 720 THEN RAISE EXCEPTION 'approval_sla_hours is 1 to 720' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('approval_sla_hours', n);
  END IF;
  IF p_cfg ? 'approval_notify' THEN
    IF jsonb_typeof(p_cfg -> 'approval_notify') <> 'boolean' THEN RAISE EXCEPTION 'approval_notify is true or false' USING ERRCODE = 'check_violation'; END IF;
    c := c || jsonb_build_object('approval_notify', p_cfg -> 'approval_notify');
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

-- The existing notice helper, with the approval_notify gate added. Same signature, so its grants stay.
CREATE OR REPLACE FUNCTION attendance_notify(p_cfg jsonb, p_event text, p_entry uuid, p_recipients uuid[], p_title text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((p_cfg ->> 'approval_notify')::boolean, true) OR NOT coalesce((p_cfg ->> 'notifications_enabled')::boolean, true) OR p_recipients IS NULL OR cardinality(p_recipients) = 0 THEN RETURN; END IF;
  BEGIN
    PERFORM public.notify(p_event, 'attendance_entry', p_entry, p_recipients, p_title, NULL, '/attendance');
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
END $$;

-- The queue. p_status: pending (every punch waiting, any date), decided or all (punches of p_from..p_to, at most 62 days). admin.settings, or attendance.read for the regions of the grant.
CREATE OR REPLACE FUNCTION attendance_approvals(p_status text DEFAULT 'pending', p_from date DEFAULT NULL, p_to date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[]; cfg jsonb := public.attendance_cfg(); sla integer := (public.attendance_cfg() ->> 'approval_sla_hours')::integer; items jsonb; np integer; nov integer;
BEGIN
  regs := public.attendance_read_scope();
  IF p_status IS NULL OR p_status NOT IN ('pending', 'decided', 'all') THEN RAISE EXCEPTION 'status is pending, decided or all' USING ERRCODE = 'check_violation'; END IF;
  IF p_status <> 'pending' AND (p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62) THEN RAISE EXCEPTION 'from and to are dates, at most 62 days apart' USING ERRCODE = 'check_violation'; END IF;
  SELECT count(*) FILTER (WHERE true), count(*) FILTER (WHERE e.in_at < now() - make_interval(hours => sla)) INTO np, nov
    FROM public.attendance_entries e LEFT JOIN public.sites st ON st.id = e.site_id
   WHERE e.approval = 'pending' AND (regs IS NULL OR st.region_id = ANY (regs));
  SELECT coalesce(jsonb_agg(r.j ORDER BY r.pend DESC, r.ts DESC), '[]'::jsonb) INTO items FROM (
    SELECT e.in_at AS ts, (e.approval = 'pending') AS pend,
      public.attendance_entry_json(e) || jsonb_build_object('display_name', u.display_name,
        'age_hours', CASE WHEN e.approval = 'pending' THEN round((extract(epoch FROM now() - e.in_at) / 3600)::numeric, 1) END,
        'overdue', e.approval = 'pending' AND e.in_at < now() - make_interval(hours => sla),
        'decided_by_name', (SELECT d.display_name FROM public.users d WHERE d.id = e.decided_by), 'decided_at', e.decided_at, 'decision_note', e.decision_note) AS j
    FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id LEFT JOIN public.sites st ON st.id = e.site_id
    WHERE e.approval <> 'none' AND (regs IS NULL OR st.region_id = ANY (regs))
      AND ((p_status = 'pending' AND e.approval = 'pending')
        OR (p_status = 'decided' AND e.approval IN ('approved', 'rejected') AND e.local_date BETWEEN p_from AND p_to)
        OR (p_status = 'all' AND e.local_date BETWEEN p_from AND p_to))
    ORDER BY (e.approval = 'pending') DESC, e.in_at DESC LIMIT 500) r;
  RETURN jsonb_build_object('status', p_status, 'sla_hours', sla, 'pending', np, 'overdue', nov, 'items', items);
END $$;

-- Many decisions with one reason. All or nothing: one punch that is not waiting (or not found) stops the whole call and nothing changes. At most 50. admin.settings (attendance_decide checks it).
CREATE OR REPLACE FUNCTION attendance_decide_many(p_ids uuid[], p_approve boolean, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE id uuid; res jsonb := '[]'::jsonb; seen uuid[] := '{}';
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  PERFORM public.calc_require_reason(p_note);
  IF p_approve IS NULL THEN RAISE EXCEPTION 'approve is true or false' USING ERRCODE = 'check_violation'; END IF;
  IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'ids is a list of 1 to 50 punches' USING ERRCODE = 'check_violation'; END IF;
  FOREACH id IN ARRAY p_ids LOOP
    IF id = ANY (seen) THEN RAISE EXCEPTION 'a punch is listed twice' USING ERRCODE = 'check_violation'; END IF;
    seen := seen || id;
    res := res || jsonb_build_array(public.attendance_decide(id, p_approve, p_note));
  END LOOP;
  RETURN jsonb_build_object('decided', cardinality(p_ids), 'items', res);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['attendance_approvals(text,date,date)', 'attendance_decide_many(uuid[],boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION attendance_approvals(text, date, date), attendance_decide_many(uuid[], boolean, text) TO pmis_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('attendance_approvals_applied', 'workflow', NULL, jsonb_build_object('attendance', 'off-site approval queue, bulk decision, notices'),
        'Attendance off-site approval workflow: queue with overdue flag, decision of many punches, notices to the approvers and to the person (migration 9418, M9, contract 0.15.9418).');
