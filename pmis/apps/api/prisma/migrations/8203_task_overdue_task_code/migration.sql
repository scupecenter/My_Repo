-- 8203_task_overdue_task_code: enhancement of the canonical task_overdue kind (8202, PR #3412), carrying the unique parts of PR #1249 (FR-10).
-- Mirror: db/sql/8203_task_overdue_task_code.sql (kept identical to prisma/migrations/8203_task_overdue_task_code/migration.sql).
--
-- The kind itself is defined once, by 8202 {days_late 0..365 default 1, repeat_days 1..60 default 7, holders default true}; the duplicate definition
-- from #1249 (migration 1158, due-date based) is removed and does not land. This migration only adds, on top of 8202:
--   task_code?  optional filter: only tasks of this one task code fire (it must be a known task code; empty means every code)
--   placeholders {{site}} (site code and name) and {{date}} (the planned date), beside {{task}}, {{region}} and {{days}} from 8202.
-- Firing states, repeat steps, audience, holders, journal and link stay exactly as 8202 defines them. Notifications only; nothing is written to the task.
--
-- alert_rule_params_errs() and alert_rules_run() are patched in place and idempotently. The patch refuses to run before 8202, so the enhancement
-- cannot be applied first and then silently lost. No table, no grant, RLS or permission change.

-- 1. the params check: allow and validate task_code
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('task_overdue' IN def) = 0 THEN
    RAISE EXCEPTION '8203 requires 8202 (the task_overdue kind) to be applied first';
  END IF;
  IF position('task_code must be a known task code' IN def) = 0 THEN
    IF position('p_params - ''days_late'' - ''repeat_days'' - ''holders''' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the task_overdue params anchor was not found';
    END IF;
    IF position('holders is true or false' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the holders check anchor was not found';
    END IF;
    def := replace(def,
      'p_params - ''days_late'' - ''repeat_days'' - ''holders''',
      'p_params - ''days_late'' - ''repeat_days'' - ''holders'' - ''task_code''');
    def := replace(def,
      'This kind takes only days_late, repeat_days and holders.',
      'This kind takes only days_late, repeat_days, holders and task_code.');
    def := replace(def, $anchor$    IF p_params ? 'holders' AND jsonb_typeof(p_params -> 'holders') <> 'boolean' THEN
      errs := errs || jsonb_build_object('path', '/params/holders', 'code', 'invalid', 'message', 'holders is true or false.');
    END IF;
$anchor$, $anchor$    IF p_params ? 'holders' AND jsonb_typeof(p_params -> 'holders') <> 'boolean' THEN
      errs := errs || jsonb_build_object('path', '/params/holders', 'code', 'invalid', 'message', 'holders is true or false.');
    END IF;
    IF p_params ? 'task_code' AND (jsonb_typeof(p_params -> 'task_code') <> 'string' OR NOT EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = p_params ->> 'task_code')) THEN
      errs := errs || jsonb_build_object('path', '/params/task_code', 'code', 'invalid', 'message', 'task_code must be a known task code.');
    END IF;
$anchor$);
    EXECUTE def;
  END IF;
END $$;

-- 2. the daily evaluation: task_code filter and the {{site}} / {{date}} placeholders
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('task_overdue' IN def) = 0 THEN
    RAISE EXCEPTION '8203 requires 8202 (the task_overdue kind) to be applied first';
  END IF;
  IF position('c.site_label' IN def) = 0 THEN
    IF position('public.wf_label(t.id) AS label, (d - t.planned_date) AS late' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rules_run: the task_overdue select anchor was not found';
    END IF;
    IF position('t.planned_date + coalesce(nullif(r.params ->> ''days_late'', '''')::int, 1) <= d' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rules_run: the task_overdue where anchor was not found';
    END IF;
    IF position('''{{days}}'', c.late::text)' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rules_run: the task_overdue placeholder anchor was not found';
    END IF;
    def := replace(def, $anchor$      FOR c IN SELECT t.id AS tid, t.region_id AS rid, public.wf_label(t.id) AS label, (d - t.planned_date) AS late, t.ball_in_court_user_id AS bic,
$anchor$, $anchor$      FOR c IN SELECT t.id AS tid, t.region_id AS rid, public.wf_label(t.id) AS label, (d - t.planned_date) AS late, t.ball_in_court_user_id AS bic,
                      t.planned_date AS pdate, coalesce((SELECT btrim(s.site_code || ' ' || coalesce(s.name, '')) FROM public.sites s WHERE s.id = t.site_id), '') AS site_label,
$anchor$);
    def := replace(def, $anchor$                 AND t.planned_date + coalesce(nullif(r.params ->> 'days_late', '')::int, 1) <= d
$anchor$, $anchor$                 AND t.planned_date + coalesce(nullif(r.params ->> 'days_late', '')::int, 1) <= d
                 AND (r.params ->> 'task_code' IS NULL OR EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.id = t.task_def_id AND td.code = r.params ->> 'task_code'))
$anchor$);
    def := replace(def, $anchor$        t_en := replace(replace(replace(r.title_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text);
        t_ar := replace(replace(replace(r.title_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text);
        b_en := replace(replace(replace(r.body_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text);
        b_ar := replace(replace(replace(r.body_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text);
$anchor$, $anchor$        t_en := replace(replace(replace(replace(replace(r.title_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text), '{{site}}', c.site_label), '{{date}}', c.pdate::text);
        t_ar := replace(replace(replace(replace(replace(r.title_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text), '{{site}}', c.site_label), '{{date}}', c.pdate::text);
        b_en := replace(replace(replace(replace(replace(r.body_en, '{{task}}', c.label), '{{region}}', c.nen), '{{days}}', c.late::text), '{{site}}', c.site_label), '{{date}}', c.pdate::text);
        b_ar := replace(replace(replace(replace(replace(r.body_ar, '{{task}}', c.label), '{{region}}', c.nar), '{{days}}', c.late::text), '{{site}}', c.site_label), '{{date}}', c.pdate::text);
$anchor$);
    IF position('c.site_label' IN def) = 0 THEN
      RAISE EXCEPTION 'alert_rules_run: the task_overdue patch did not apply';
    END IF;
    EXECUTE def;
  END IF;
END $$;
