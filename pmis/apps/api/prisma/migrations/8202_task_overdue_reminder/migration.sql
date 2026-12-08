-- 8202_task_overdue_reminder (GAP2-02, reminders): a late task now reminds the people who hold it. Notifications only, additive, no table.
-- Mirror: db/sql/8202_task_overdue_reminder.sql (kept identical to prisma/migrations/8202_task_overdue_reminder/migration.sql).
--
-- GAP. The notification policy (0530) reminds and escalates approvals (in_review, in_approval) and alerts the Team Leads about idle tasks, but a task that is
-- past its planned date while still waiting for its ENTRY (open, entry or rejected) never reminded the person who has to enter it.
--
-- KIND task_overdue {days_late 0..365 default 1, repeat_days 1..60 default 7, holders boolean default true}
--   fires for every task of an active state (open, entry, rejected; not N/A, not locked, not suspended) whose planned date plus days_late has passed.
--   It fires again every repeat_days while the task stays late (period: the number of the repeat step), and stops when the task leaves the entry states.
--   Audience: the rule audience (System Admin group or module holders of the task region), as every rule, PLUS, while holders is true, the holder of the entry:
--   the person the ball is with, else the people who may enter in the matrix cell of the task (level entry). One notice per holder and step, deduped by the
--   rule journal (target h:<task>). Placeholders: {{task}}, {{region}}, {{days}} (days late). Link: /tasks/<id>.
--   Because it is an alert rule it also gets the actions of 8201 when that migration is present (they run for the audience notification), the dry run,
--   the run log and the lock of every rule. The hourly policy tick and the approval reminders are unchanged. Nothing is written to the task.
-- Settings: Settings > Alerts > Rules (and the Automation centre template "Late task reminder"). No permission, grant or RLS change.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('task_overdue' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''task_overdue'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('task_overdue' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'task_overdue' THEN
    IF p_params - 'days_late' - 'repeat_days' - 'holders' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only days_late, repeat_days and holders.');
    END IF;
    IF p_params ? 'days_late' AND (coalesce(p_params ->> 'days_late', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days_late')::numeric BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/params/days_late', 'code', 'invalid', 'message', 'days_late is 0 to 365.');
    END IF;
    IF p_params ? 'repeat_days' AND (coalesce(p_params ->> 'repeat_days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'repeat_days')::numeric BETWEEN 1 AND 60)) THEN
      errs := errs || jsonb_build_object('path', '/params/repeat_days', 'code', 'invalid', 'message', 'repeat_days is 1 to 60.');
    END IF;
    IF p_params ? 'holders' AND jsonb_typeof(p_params -> 'holders') <> 'boolean' THEN
      errs := errs || jsonb_build_object('path', '/params/holders', 'code', 'invalid', 'message', 'holders is true or false.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 2b. alert_rule_notify gains an optional recipient list: the 8-arg body (0342, per-user rows through notify_one since 3031/ENG-24), plus p_only_users (uuid[] DEFAULT NULL). When non-null the
-- recipients are exactly those users (still only active, not deleted, not break-glass, with locale-picked titles); when null the rule audience
-- resolves exactly as before, so every existing 8-arg call keeps working. The holders branch of 8202 below uses it.
-- Routing the holders through this function (instead of a direct INSERT into notifications) also keeps the web notification-title coverage
-- guard green: the direct insert carried a caller-built title expression it flags.
DROP FUNCTION IF EXISTS alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text);
CREATE OR REPLACE FUNCTION alert_rule_notify(p_rule_id uuid, p_period text, p_target text, p_region integer, p_title jsonb, p_body jsonb, p_link text, p_module text, p_only_users uuid[] DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.alert_rules; n integer := 0; u record;
BEGIN
  -- door: the application role may run this only inside the signed alert_rules job (the same proof as client_error_purge, 9364; the job name is the
  -- signed context's job_name, read through app_ctx_get). app_ctx_legacy() is true for migrations, seeds and a superuser session, never for a login role
  -- that is a member of pmis_app. Every caller (alert_rules_run, alert_rules_kpi_run and the task_overdue branch inside alert_rules_run) runs inside
  -- that one job.
  IF NOT public.app_ctx_legacy()
     AND (public.app_ctx() ->> 'via' IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS DISTINCT FROM 'alert_rules') THEN
    RAISE EXCEPTION 'wf:action_forbidden:{"detail":"Alert rule notifications run only inside the alert rules job."}';
  END IF;
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule_id AND x.enabled;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (p_rule_id, p_period, p_target) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR u IN (
    SELECT x.user_id, CASE WHEN x.locale = 'ar' THEN 'ar' ELSE 'en' END AS loc
    FROM (
      -- when p_only_users is given, only those users
      SELECT ux.id AS user_id, ux.locale FROM public.users ux
      WHERE p_only_users IS NOT NULL AND ux.id = ANY(p_only_users)
        AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      UNION
      -- the System Admins group members
      SELECT gm.user_id, ux.locale FROM public.group_members gm
        JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
        JOIN public.users ux ON ux.id = gm.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE p_only_users IS NULL AND r.audience ->> 'type' = 'system_admin'
      UNION
      -- the active users whose current assignments cover the module; an item region narrows the reach as in weekly_digest_notify
      SELECT a.user_id, ux.locale FROM public.user_role_assignments a
        JOIN public.users ux ON ux.id = a.user_id AND ux.status = 'active' AND ux.deleted_at IS NULL AND NOT ux.is_break_glass
      WHERE p_only_users IS NULL
        AND r.audience ->> 'type' = 'module'
        AND a.valid_from <= now() AND (a.valid_to IS NULL OR a.valid_to > now())
        AND (a.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules m WHERE m.assignment_id = a.id AND m.module_key = r.audience ->> 'module'))
        AND (p_region IS NULL OR a.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions y WHERE y.assignment_id = a.id AND y.region_id = p_region))
    ) x
  ) LOOP
    IF public.notify_one(u.user_id, 'alert_rule', coalesce(nullif(p_title ->> u.loc, ''), p_title ->> 'en'),
                         coalesce(nullif(p_body ->> u.loc, ''), p_body ->> 'en'), p_link, NULL, NULL, p_module) IS NOT NULL THEN
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text, uuid[]) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text, uuid[]) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text, uuid[]) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text, uuid[]) TO pmis_app;
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('task_overdue' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'task_overdue' THEN
      FOR c IN SELECT t.id AS tid, t.region_id AS rid, public.wf_label(t.id) AS label, (d - t.planned_date) AS late, t.ball_in_court_user_id AS bic,
                      rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar,
                      (SELECT mc.id FROM public.task_definitions td JOIN public.matrix_cells mc ON mc.stage_id = td.stage_id
                         WHERE td.id = t.task_def_id AND mc.level = 1 AND (mc.task_def_id IS NULL OR mc.task_def_id = td.id) AND (mc.region_id IS NULL OR mc.region_id = t.region_id)
                         ORDER BY (mc.task_def_id IS NOT NULL)::int * 2 + (mc.region_id IS NOT NULL)::int DESC, mc.id LIMIT 1) AS cell
               FROM public.task_instances t JOIN public.regions rg ON rg.id = t.region_id
               WHERE t.state::text IN ('open', 'entry', 'rejected') AND NOT t.is_na AND t.planned_date IS NOT NULL
                 AND t.planned_date + coalesce(nullif(r.params ->> 'days_late', '')::int, 1) <= d
               ORDER BY t.id LOOP
        t_en := replace(replace(replace(r.title_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text);
        t_ar := replace(replace(replace(r.title_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text);
        b_en := replace(replace(replace(r.body_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text);
        b_ar := replace(replace(replace(r.body_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text);
        per := 'od:' || ((c.late - coalesce(nullif(r.params ->> 'days_late', '')::int, 1)) / coalesce(nullif(r.params ->> 'repeat_days', '')::int, 7))::text;
        n := n + public.alert_rule_notify(r.id, per, c.tid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/tasks/' || c.tid::text), 'sites');
        IF coalesce((r.params ->> 'holders')::boolean, true) THEN
          holders := CASE WHEN c.bic IS NOT NULL THEN ARRAY[c.bic]
            ELSE coalesce((SELECT array_agg(e.user_id) FROM public.reg_eligible_cell(c.cell, c.rid, 'sites', 'entry'::public."PermissionLevel") e WHERE c.cell IS NOT NULL), '{}'::uuid[]) END;
          n := n + public.alert_rule_notify(r.id, per, 'h:' || c.tid::text, c.rid,
                    jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                    coalesce(r.link, '/tasks/' || c.tid::text), 'sites', holders);
        END IF;
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    def := regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', replace(ins, '\', '\\') || '\1');
    -- the two variables the branch needs
    IF position('DECLARE' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules_run: the declare anchor was not found'; END IF;
    def := regexp_replace(def, 'DECLARE', 'DECLARE per text; m integer; holders uuid[];');
    EXECUTE def;
  END IF;
END $$;
