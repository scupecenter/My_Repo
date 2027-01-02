-- 202701021415_attendance_payroll (M10 Attendance payroll file polish, contract 0.15.2270). Spec: docs/plans/specs/m10-attendance-payroll-csv.md.
-- Mirror: db/sql/202701021415_attendance_payroll.sql (kept byte-identical). Stacked on M9 (2260), M8 (2250) and M4 (2150). No new table, no new permission key, no grant to a table.
--
-- WHAT. The monthly figures per person get: hours on a weekend and hours on a holiday kept apart (M4 counted every non-working day as holiday), late minutes and late days against
--   the shift of each punch, absence days (working days of the month inside a recorded absence; the fact only, never the kind), the number of sites, and an optional site filter
--   by site code. attendance_payroll(text) keeps its signature and calls the new attendance_payroll(text, text), so every grant stays. The file itself (CSV only) is built in the API.

SELECT set_config('app.region_ids', '*', true);

-- Minutes late of one punch: after the shift start plus its grace, in the business time zone (the rule of the daily report). 0 without a shift.
CREATE OR REPLACE FUNCTION attendance_late_min(p_in timestamptz, p_shift text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((
    SELECT greatest(0, (extract(hour FROM (p_in AT TIME ZONE public.attendance_tz())::time)::integer * 60 + extract(minute FROM (p_in AT TIME ZONE public.attendance_tz())::time)::integer)
                       - (extract(hour FROM (sh ->> 'start')::time)::integer * 60 + extract(minute FROM (sh ->> 'start')::time)::integer) - coalesce((sh ->> 'grace_min')::integer, 0))
    FROM jsonb_array_elements(public.attendance_cfg() -> 'shifts') sh WHERE sh ->> 'code' = p_shift), 0)
$$;

CREATE OR REPLACE FUNCTION attendance_payroll(p_month text, p_site_code text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a date; b date; regs integer[]; site uuid := NULL;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  regs := public.attendance_read_scope();
  IF p_month IS NULL OR p_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR substr(p_month, 1, 4)::integer NOT BETWEEN 2000 AND 2100 THEN RAISE EXCEPTION 'month is YYYY-MM, year 2000 to 2100' USING ERRCODE = 'check_violation'; END IF;
  IF p_site_code IS NOT NULL AND btrim(p_site_code) <> '' THEN
    SELECT s.id INTO site FROM public.sites s WHERE s.site_code = btrim(p_site_code) AND (regs IS NULL OR s.region_id = ANY (regs));
    IF site IS NULL THEN RAISE EXCEPTION 'unknown site code' USING ERRCODE = 'check_violation'; END IF;
  END IF;
  a := (p_month || '-01')::date; b := (a + interval '1 month')::date - 1;
  RETURN jsonb_build_object('month', p_month, 'site_code', nullif(btrim(coalesce(p_site_code, '')), ''), 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('user_id', g.user_id, 'display_name', g.nm, 'email', g.em, 'days', g.days, 'payable_minutes', g.pay,
                                        'weekend_minutes', g.wk, 'holiday_minutes', g.hol, 'late_minutes', g.late, 'late_days', g.late_days,
                                        'absence_days', coalesce((SELECT count(*) FROM generate_series(a, b, interval '1 day') d
                                                                   WHERE public.cal_is_workday(d::date)
                                                                     AND EXISTS (SELECT 1 FROM public.absences ab WHERE ab.user_id = g.user_id AND d::date BETWEEN ab.from_date AND ab.to_date)), 0)::integer,
                                        'sites', g.sites,
                                        'off_site_entries', g.off, 'pending_entries', g.pend, 'rejected_entries', g.rej, 'open_entries', g.opn, 'adjusted_entries', g.adj) ORDER BY g.nm)
    FROM (
      SELECT e.user_id, u.display_name AS nm, u.email AS em,
        count(DISTINCT e.local_date) FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved'))::integer AS days,
        coalesce(sum(round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60)) FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved')), 0)::integer AS pay,
        coalesce(sum(round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60))
                   FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved') AND NOT public.cal_is_workday(e.local_date)
                           AND NOT EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = e.local_date)), 0)::integer AS wk,
        coalesce(sum(round(extract(epoch FROM coalesce(e.adj_out_at, e.out_at) - coalesce(e.adj_in_at, e.in_at)) / 60))
                   FILTER (WHERE e.out_at IS NOT NULL AND e.approval IN ('none', 'approved')
                           AND EXISTS (SELECT 1 FROM public.holidays h WHERE h.calendar_id = public.cal_default() AND h.date = e.local_date)), 0)::integer AS hol,
        coalesce(sum(public.attendance_late_min(coalesce(e.adj_in_at, e.in_at), e.shift_code)) FILTER (WHERE e.approval IN ('none', 'approved')), 0)::integer AS late,
        count(*) FILTER (WHERE e.approval IN ('none', 'approved') AND public.attendance_late_min(coalesce(e.adj_in_at, e.in_at), e.shift_code) > 0)::integer AS late_days,
        count(DISTINCT e.site_id)::integer AS sites,
        count(*) FILTER (WHERE NOT e.in_on_site)::integer AS off,
        count(*) FILTER (WHERE e.approval = 'pending')::integer AS pend,
        count(*) FILTER (WHERE e.approval = 'rejected')::integer AS rej,
        count(*) FILTER (WHERE e.out_at IS NULL)::integer AS opn,
        count(*) FILTER (WHERE e.adjusted)::integer AS adj
      FROM public.attendance_entries e JOIN public.users u ON u.id = e.user_id JOIN public.sites st ON st.id = e.site_id
      WHERE e.local_date BETWEEN a AND b AND (regs IS NULL OR st.region_id = ANY (regs)) AND (site IS NULL OR e.site_id = site) GROUP BY e.user_id, u.display_name, u.email) g), '[]'::jsonb));
END $$;

-- The M4 door keeps its signature and its grants; it is the new one without a site filter.
CREATE OR REPLACE FUNCTION attendance_payroll(p_month text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT public.attendance_payroll(p_month, NULL::text));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['attendance_late_min(timestamptz,text)', 'attendance_payroll(text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT EXECUTE ON FUNCTION attendance_payroll(text, text) TO sham_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('attendance_payroll_applied', 'workflow', NULL, jsonb_build_object('attendance', 'payroll figures: weekend and holiday hours, late, absence days, site filter'),
        'Attendance payroll file polish: weekend and holiday hours apart, late and absence figures, site filter (migration 2270, M10, contract 0.15.2270).');
