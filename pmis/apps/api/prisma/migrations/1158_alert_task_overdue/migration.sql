-- 1158_alert_task_overdue: one more alert kind for the generic alert rules (FR-10 Automation rules, in-scope part). Notifications only, additive.
-- Mirror: db/sql/1158_alert_task_overdue.sql (kept identical to prisma/migrations/1158_alert_task_overdue/migration.sql).
--
--   task_overdue  {days_late 1..365, task_code?}  fires for every active site task that is still open and whose due date passed at least `days_late` days ago
--                 (optionally only the tasks of one task code). period: the due date, target: the task id (a moved due date fires again). Placeholders: {{site}},
--                 {{region}}, {{days}} (days late), {{date}} (the due date), {{task}} (the task code). It tells the audience; it changes no task, no owner and no date
--                 (acting on behalf of a user is not part of this version).
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects: each is patched in place and idempotently, so kinds
-- added by other migrations stay. No table, no role grant widened, no permission change. Audience, templates and journal are those of 0342.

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
    IF p_params - 'days_late' - 'task_code' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes days_late and task_code.');
    END IF;
    IF coalesce(p_params ->> 'days_late', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days_late')::numeric BETWEEN 1 AND 365) THEN
      errs := errs || jsonb_build_object('path', '/params/days_late', 'code', 'invalid', 'message', 'days_late is 1 to 365.');
    END IF;
    IF p_params ? 'task_code' AND (jsonb_typeof(p_params -> 'task_code') <> 'string' OR NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = p_params ->> 'task_code')) THEN
      errs := errs || jsonb_build_object('path', '/params/task_code', 'code', 'invalid', 'message', 'task_code must be a known task code.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('task_overdue' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'task_overdue' THEN
      FOR c IN SELECT s.id AS sid, s.region_id AS rid, s.site_code || ' ' || coalesce(s.name, '') AS label, td.code AS tcode, t.id AS tid, t.due_date AS dt,
                      rg.name_en AS nen, coalesce(rg.name_ar, rg.name_en) AS nar, (d - t.due_date) AS late_days
               FROM public.task_instances t
               JOIN public.task_definitions td ON td.id = t.task_def_id
               JOIN public.sites s ON s.id = t.site_id AND s.is_active
               JOIN public.regions rg ON rg.id = s.region_id
               WHERE t.state::text NOT IN ('approved', 'na', 'skipped') AND NOT coalesce(t.is_na, false)
                 AND t.due_date IS NOT NULL AND t.due_date <= d - (r.params ->> 'days_late')::int
                 AND (r.params ->> 'task_code' IS NULL OR td.code = r.params ->> 'task_code')
               ORDER BY t.due_date, t.id LIMIT 500 LOOP
        t_en := replace(replace(replace(replace(replace(r.title_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.late_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        t_ar := replace(replace(replace(replace(replace(r.title_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.late_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        b_en := replace(replace(replace(replace(replace(r.body_en, '{{site}}', btrim(c.label)), '{{region}}', c.nen), '{{days}}', c.late_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        b_ar := replace(replace(replace(replace(replace(r.body_ar, '{{site}}', btrim(c.label)), '{{region}}', c.nar), '{{days}}', c.late_days::text), '{{date}}', c.dt::text), '{{task}}', c.tcode);
        n := n + public.alert_rule_notify(r.id, 'overdue:' || c.dt::text, c.tid::text, c.rid,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/sites/' || c.sid::text), 'sites');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;
