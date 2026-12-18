-- 1520_time_followups (contract 0.15.1520, WH-16 / ENG-12 follow-ups): the dashboard hours card and the timesheet notices. Mirror: db/sql/1520_time_followups.sql (kept byte-identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. The card code `time_hours` in the dashboard settings catalogue (patched in place like 0885). The catalogue only: no layout shows the card until a
--      person adds it, and the card reads nothing while time tracking is off.
--   2. time_week_notify(p_day), IN-APP NOTIFICATION ONLY, for the daily job:
--      (a) a reminder to each active person who has time entries in the week that just ended but never submitted it;
--      (b) an alert for each week in state submitted to the holders of the existing approvals.approve right in the regions of the week's entries
--          (found the way wf_actor_regions reads the same grants, in reverse; the person itself is never alerted).
--      One notice per person and week (the title carries the week). No mail rule: a kind is mailed only if an admin adds it to mail.notification_kinds (0055).
--   No table, no setting, no permission change. Additive. SAFE TO REPEAT.
--
-- GRANT THAT NEEDS THE OWNER'S OWN YES (the marked block at the end): pmis_app gets EXECUTE on time_week_notify(date) so the daily job can call it,
-- the same shape as weekly_digest_notify (0166). Nothing else is granted to pmis_app here.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.time_week_notify(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c jsonb := public.time_cfg();
  d date := coalesce(p_day, public.cal_today());
  wk date; n integer := 0; m integer := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'time_week_notices' THEN RAISE EXCEPTION 'job context required' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: only the signed time_week_notices job
  IF NOT coalesce((c ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  wk := public.time_week_of(d - 7, c ->> 'week_start');

  -- (a) the reminder: entries in the week that just ended, no submitted or approved week, one notice per person and week
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT p.person_id, 'in_app', 'time_submit_reminder',
         'Timesheet still open: week of ' || to_char(wk, 'YYYY-MM-DD'),
         'You have ' || p.n::text || ' time ' || CASE WHEN p.n = 1 THEN 'entry' ELSE 'entries' END
           || ' in the week of ' || to_char(wk, 'YYYY-MM-DD') || ' and it was not submitted.',
         '/my-work/timesheet'
  FROM (
    SELECT e.person_id, count(*)::int AS n
    FROM public.time_entries e
    JOIN public.users u ON u.id = e.person_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE e.day >= wk AND e.day < wk + 7
    GROUP BY e.person_id
  ) p
  WHERE NOT EXISTS (SELECT 1 FROM public.timesheet_weeks w WHERE w.person_id = p.person_id AND w.week_start = wk AND w.state IN ('submitted', 'approved'))
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = p.person_id AND nt.kind = 'time_submit_reminder'
                    AND nt.title = 'Timesheet still open: week of ' || to_char(wk, 'YYYY-MM-DD'));
  GET DIAGNOSTICS n = ROW_COUNT;

  -- (b) the approver alert: each week in state submitted (of the last 30 days), one notice per holder and week
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
  SELECT DISTINCT h.user_id, 'in_app', 'time_week_pending', h.title, h.body, '/my-work/timesheet'
  FROM (
    SELECT hh.user_id,
           'Timesheet waiting for approval: ' || pu.display_name || ', week of ' || to_char(w.week_start, 'YYYY-MM-DD') AS title,
           pu.display_name || ' submitted the week of ' || to_char(w.week_start, 'YYYY-MM-DD') || ' ('
             || coalesce((SELECT sum(e2.minutes) FROM public.time_entries e2
                          WHERE e2.person_id = w.person_id AND e2.day >= w.week_start AND e2.day < w.week_start + 7), 0)::text
             || ' minutes). It waits for a decision.' AS body
    FROM public.timesheet_weeks w
    JOIN public.users pu ON pu.id = w.person_id
    JOIN LATERAL (SELECT DISTINCT e.region_id FROM public.time_entries e
                  WHERE e.person_id = w.person_id AND e.day >= w.week_start AND e.day < w.week_start + 7) er ON true
    JOIN LATERAL (
      SELECT ua.user_id
      FROM public.user_role_assignments ua
      JOIN public.users au ON au.id = ua.user_id AND au.status = 'active' AND au.deleted_at IS NULL AND NOT au.is_break_glass
      WHERE ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
        AND ua.user_id <> w.person_id
        AND (ua.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions ar WHERE ar.assignment_id = ua.id AND ar.region_id = er.region_id))
        AND EXISTS (SELECT 1 FROM public.user_role_assignment_profiles ap
                    JOIN public.permission_profiles pp ON pp.id = ap.profile_id AND pp.is_active
                    JOIN public.permission_grants g ON g.profile_id = pp.id AND g.action = 'approve'::"PermissionAction"
                    WHERE ap.assignment_id = ua.id
                      AND (g.module_key = 'approvals' OR 'approvals' LIKE g.module_key || '.%')
                      AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m
                                                     WHERE m.assignment_id = ua.id AND m.module_key = split_part(g.module_key, '.', 1))))
    ) hh ON true
    WHERE w.state = 'submitted' AND w.submitted_at >= d - 30
  ) h
  WHERE NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = h.user_id AND nt.kind = 'time_week_pending' AND nt.title = h.title);
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;

GRANT SELECT ON public.time_entries, public.timesheet_weeks, public.users, public.user_role_assignments, public.user_role_assignment_regions,
  public.user_role_assignment_modules, public.user_role_assignment_profiles, public.permission_profiles, public.permission_grants, public.notifications TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION public.time_week_notify(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.time_week_notify(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.time_week_notify(date) TO pmis_definer;
END $$;

-- The card joins the dashboard settings catalogue (idempotent; the function accumulates: patched, never redefined; the pattern of 0885).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_catalogue()'::regprocedure);
  IF position('"code":"time_hours"' IN def) = 0 THEN
    IF position('{"code":"regions"' IN def) = 0 THEN RAISE EXCEPTION 'dashboard_settings_catalogue: the regions card was not found'; END IF;
    def := replace(def, '{"code":"regions"', '{"code":"time_hours","label_en":"Logged hours: the current week of the signed-in person (time tracking)","label_ar":"الساعات المسجلة: الأسبوع الحالي للشخص (تتبع الوقت)"},{"code":"regions"');
    EXECUTE def;
  END IF;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- GRANT THAT NEEDS THE OWNER'S OWN YES (also listed in the pull request): the daily job runs as the app role, so pmis_app must execute the door
-- (the same shape as weekly_digest_notify in 0166). Everything else of this migration works without it; only the notices stay silent until it is in.
-- ---------------------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.time_week_notify(date) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('time_followups_applied', 'workflow', NULL, jsonb_build_object('function', 'time_week_notify', 'dashboard_card', 'time_hours'),
        'WH-16 / ENG-12 follow-ups (migration 1520): dashboard hours card in the catalogue, timesheet reminder and approver alert.');
