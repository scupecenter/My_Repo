-- 3150_calendar_engine (ENG-28): one shared working-calendar engine, default OFF.
--
-- WHAT. The product counted working days in three places:
--   1. The shared engine of 0017 (cal_is_workday / cal_networkdays / cal_workdays_between / cal_add_workdays over work_calendars + holidays):
--      every SLA date, gate, dashboard extra, task view, insight, escalation, digest, daily plan, absence and bulk operation.
--   2. dash_build_cal (0039): the dashboard rebuilt the working-day flag of every day of 2020..2035 inline (the same weekend array and the same
--      holidays, a second copy of the day rule).
--   3. notif_policy_tick (0530): the approval escalation counted days whose weekday sits in the notifications.policy work_days array — with
--      work_days_follow_calendar on it follows the weekends of the default calendar but never its holidays.
--   This migration deletes copy 2 (dash_build_cal now derives each day from cal_is_workday — identical flags, one rule) and puts copy 3 behind
--   the switch `calendar.engine` (guarded setting, default false): while off the escalation counts exactly as before; while on it counts through
--   the shared engine (cal_workdays_between on the default calendar: weekends and holidays of the one calendar). The audit of every other
--   working-day reader found no further copy: the week buckets (status_updates, alert rules, issues trend, snapshot weekday, weekly digest,
--   export schedules) and the personal quiet hours are scheduling, not working-day math, and stay untouched. No register computes working days,
--   so no register rule or link changes.
--
-- WHO. The switch is read by every signed-in user (like the calendar confirmation) and written by a System Admin or a delegate of `calendars`
-- edit for all regions, with a reason and If-Match, audited as calendar_engine_update — the same door as the calendar confirmation (0072).
-- No table, no RLS, no permission key, no grant beyond the pmis_app EXECUTE of the three new functions.
--
-- SAFE TO REPEAT. The setting seeds once (ON CONFLICT DO NOTHING); the triggers and functions are CREATE OR REPLACE / CREATE TRIGGER on a fresh key.
--
-- Mirror: db/sql/3150_calendar_engine.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The guarded switch, default OFF (the trigger shape of rag.thresholds, 2860; the guarded-key function is 0072's).
-- ---------------------------------------------------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('calendar.engine', 'false'::jsonb,
        'ENG-28: true = every working-day count goes through the shared calendar engine (the weekends and the holidays of the default work calendar); false = the legacy per-feature count.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TRIGGER b_settings_calendar_engine BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'calendar.engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_calendar_engine_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'calendar.engine' OR NEW.key = 'calendar.engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_calendar_engine_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'calendar.engine') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The read and the guarded write (the door of admin_set_calendar_confirmation, 0072).
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION calendar_engine_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT (s.value #>> '{}')::boolean FROM public.settings s WHERE s.key = 'calendar.engine'), false)
$$;

CREATE OR REPLACE FUNCTION calendar_engine_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  RETURN jsonb_build_object(
    'enabled', public.calendar_engine_on(),
    'version', public.settings_etag('calendar.engine'),
    'can_edit', (public.app_actor_is_admin('calendars', 'edit') AND public.app_actor_region_filter('calendars', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_save_calendar_engine(p_enabled boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('calendars', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'true or false.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('calendar.engine', 'false'::jsonb,
          'ENG-28: true = every working-day count goes through the shared calendar engine (the weekends and the holidays of the default work calendar); false = the legacy per-feature count.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'calendar.engine' FOR UPDATE;
  cur := public.calendar_engine_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
      CASE WHEN p_enabled THEN 'The shared calendar engine is already on.' ELSE 'The shared calendar engine is already off.' END));
  END IF;
  UPDATE public.settings SET value = to_jsonb(p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'calendar.engine';
  res := public.calendar_engine_json();
  PERFORM public.log_audit_write('calendar_engine_update', 'setting', 'calendar.engine',
    jsonb_build_object('enabled', cur -> 'enabled'), jsonb_build_object('enabled', res -> 'enabled'), btrim(p_reason));
  RETURN res;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The one escalation count. Engine off: the legacy count of 0530 (weekday in the policy work_days, holidays never subtracted), bit for bit.
--    Engine on: the shared engine on the default calendar (the start day is not counted, like every SLA). Same window: the days strictly after
--    p_opened, p_today counted; a same-day or reversed pair is 0, as the legacy count already is.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION notif_escalation_wd(p_opened date, p_today date, p_workdays integer[]) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF p_opened IS NULL OR p_today IS NULL THEN RETURN 0; END IF;
  IF public.calendar_engine_on() THEN
    RETURN greatest(public.cal_workdays_between(p_opened, p_today, public.cal_default()), 0);
  END IF;
  RETURN (SELECT count(*) FROM generate_series(p_opened + 1, p_today, interval '1 day') d
          WHERE extract(dow FROM d)::integer = ANY (p_workdays))::integer;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. notif_policy_tick of 0530, one line changed: the escalation count goes through notif_escalation_wd. Everything else is verbatim.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION notif_policy_tick(p_now timestamptz DEFAULT now()) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v jsonb := public.notif_policy_view(public.notif_policy_raw());
  tz text := v ->> 'timezone'; enabled boolean := (v ->> 'enabled')::boolean;
  remind_h integer := coalesce((v -> 'thresholds' ->> 'approval_remind_hours')::integer, 48);
  esc_d integer := coalesce((v -> 'thresholds' ->> 'approval_escalate_days')::integer, 5);
  retain integer := coalesce((v -> 'thresholds' ->> 'retention_days')::integer, 180);
  workdays integer[] := ARRAY(SELECT jsonb_array_elements_text(v -> 'work_days')::integer);
  today date := (p_now AT TIME ZONE tz)::date;
  idle_on boolean := coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'tasks.idle_alert'), true);
  idle_n integer := public.task_stale_idle_days();
  n_rem integer := 0; n_esc integer := 0; n_nh integer := 0; n_idle integer := 0; n_purged integer := 0;
BEGIN
  IF enabled THEN
    -- reminder to the holders of the level
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT e.user_id, 'in_app'::public."NotifyChannel", 'approval_due', 'Approval reminder',
           i.label || ': waiting for your ' || i.kind || ' for more than ' || remind_h::text || ' hours.', i.task_id, i.link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e
    WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL AND (i.claimant IS NULL OR i.claimant = e.user_id)
      AND i.level_opened_at <= p_now - remind_h * interval '1 hour'
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = e.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval reminder'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
    GET DIAGNOSTICS n_rem = ROW_COUNT;
    -- escalation to the Team Lead of the region
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'approval_due', 'Approval escalated',
           i.label || ': waiting at the ' || i.kind || ' level for more than ' || esc_d::text || ' working days.', i.task_id, i.link
    FROM public.notif_waiting_items() i
    CROSS JOIN LATERAL public.notif_escalation_targets(i.region_id) g
    WHERE i.level_opened_at IS NOT NULL
      AND public.notif_escalation_wd((i.level_opened_at AT TIME ZONE tz)::date, today, workdays) >= esc_d
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'approval_due' AND nt.title = 'Approval escalated'
                      AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
    GET DIAGNOSTICS n_esc = ROW_COUNT;
    -- idle tasks to the Team Lead
    IF idle_on THEN
      INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
      SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'idle_task_alert', 'Task idle', public.wf_label(x.id) || ': no activity for ' || x.wd::text || ' working days.', x.id, '/tasks/' || x.id::text
      FROM (
        SELECT t.id, t.region_id, la.at,
               public.cal_workdays_between(public.cal_local_date(la.at), public.cal_today(), r.calendar_id) AS wd
        FROM public.task_instances t
        LEFT JOIN public.sla_rules r ON r.id = t.sla_rule_id
        CROSS JOIN LATERAL (SELECT coalesce(greatest(
             t.level_opened_at,
             (SELECT max(a.at) FROM public.audit_log a WHERE a.entity_type = 'task' AND a.entity_id = t.id::text AND a.actor_id IS NOT NULL),
             (SELECT max(w.created_at) FROM public.workflow_steps w WHERE w.task_id = t.id AND w.acted_by IS NOT NULL),
             (SELECT max(c.created_at) FROM public.comments c WHERE c.task_id = t.id),
             (SELECT max(f.uploaded_at) FROM public.document_slots ds JOIN public.document_files f ON f.slot_id = ds.id WHERE ds.task_id = t.id)), t.updated_at) AS at) la
        WHERE t.state::text IN ('open', 'entry', 'in_review', 'in_approval')) x
      CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
      WHERE x.wd >= idle_n
        AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'idle_task_alert' AND nt.task_id = x.id AND nt.created_at >= x.at);
      GET DIAGNOSTICS n_idle = ROW_COUNT;
    END IF;
  END IF;
  -- a level nobody can act on: to the System Admins, whatever the switch (the kind is mandatory)
  INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
  SELECT DISTINCT a.user_id, 'in_app'::public."NotifyChannel", 'no_holder', 'Level has no holder', i.label || ': nobody can act on the ' || i.kind || ' level.', i.task_id, i.link
  FROM public.notif_waiting_items() i
  CROSS JOIN public.notif_admin_users() a
  WHERE i.cell IS NOT NULL AND i.level_opened_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.reg_eligible_cell(i.cell, i.region_id, i.module, i.kind::public."PermissionLevel") e WHERE i.claimant IS NULL OR i.claimant = e.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = a.user_id AND nt.kind = 'no_holder' AND nt.title = 'Level has no holder'
                    AND nt.link = i.link AND nt.created_at >= i.level_opened_at);
  GET DIAGNOSTICS n_nh = ROW_COUNT;
  IF retain >= 1 THEN
    -- 0582 purge of old notification decisions, kept here because this function is replaced as a whole (the 0530 body had no such line)
    DELETE FROM public.notification_decisions WHERE created_at < p_now - coalesce((public.notif_personal_cfg() ->> 'decision_retention_days')::integer, 30) * interval '1 day';
    DELETE FROM public.notifications WHERE created_at < p_now - retain * interval '1 day';
    GET DIAGNOSTICS n_purged = ROW_COUNT;
  END IF;
  RETURN jsonb_build_object('reminders', n_rem, 'escalations', n_esc, 'idle', n_idle, 'no_holder', n_nh, 'purged', n_purged);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 5. dash_build_cal of 0039: the day flag now comes from the engine (cal_is_workday), deleting the second copy of the rule. cal_is_workday on
--    the default calendar is exactly the expression it replaces (the same weekend array, the same holidays), so every flag is unchanged.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION dash_build_cal() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cal uuid := public.cal_default();
BEGIN
  DROP TABLE IF EXISTS _dcal;
  CREATE TEMP TABLE _dcal ON COMMIT DROP AS
    SELECT x.d, x.is_wd, (count(*) FILTER (WHERE x.is_wd) OVER (ORDER BY x.d))::integer AS wd
    FROM (SELECT g::date AS d, public.cal_is_workday(g::date, cal) AS is_wd
          FROM generate_series(DATE '2019-12-31', DATE '2036-01-01', interval '1 day') g) x;
  CREATE UNIQUE INDEX ON _dcal (d);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 6. Ownership and grants: the redefined functions keep theirs (CREATE OR REPLACE preserves owner and grants); the new ones get the 0849 shape.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER FUNCTION calendar_engine_on() OWNER TO pmis_definer;
ALTER FUNCTION calendar_engine_json() OWNER TO pmis_definer;
ALTER FUNCTION admin_save_calendar_engine(boolean, text, integer) OWNER TO pmis_definer;
ALTER FUNCTION notif_escalation_wd(date, date, integer[]) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION calendar_engine_on() FROM PUBLIC;
REVOKE ALL ON FUNCTION calendar_engine_json() FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_save_calendar_engine(boolean, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION notif_escalation_wd(date, date, integer[]) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
  GRANT EXECUTE ON FUNCTION calendar_engine_on() TO pmis_definer;
  GRANT EXECUTE ON FUNCTION calendar_engine_json() TO pmis_definer;
  GRANT EXECUTE ON FUNCTION admin_save_calendar_engine(boolean, text, integer) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION notif_escalation_wd(date, date, integer[]) TO pmis_definer;
END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
  GRANT EXECUTE ON FUNCTION calendar_engine_on() TO pmis_app;
  GRANT EXECUTE ON FUNCTION calendar_engine_json() TO pmis_app;
  GRANT EXECUTE ON FUNCTION admin_save_calendar_engine(boolean, text, integer) TO pmis_app;
  GRANT EXECUTE ON FUNCTION notif_escalation_wd(date, date, integer[]) TO pmis_app;
END IF; END $$;
