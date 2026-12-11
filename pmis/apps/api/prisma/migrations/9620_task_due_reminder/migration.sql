-- 9620_task_due_reminder: a direct 'your task is due / overdue' reminder to the task assignee (ball holder).
--
-- WHAT WAS MISSING. The verification of 2026-12-11 found: idle_task_alert goes to the Team Leads, SLA escalation
-- goes to the escalation role, expiry radar covers register-row dates, and the due-date reminders of #1605
-- (migration 1570) cover snags, issues, risks, meeting actions and document slots -- none of them tells the
-- assignee of a TASK that the task itself is due. This migration adds that missing reminder. It does not rebuild
-- any of the above.
-- WHAT. task_due_notify(timestamptz): a new function, definer-owned; EXECUTE to pmis_definer and pmis_app (the
-- job calls it), no other grant, no table, no trigger. The hourly job tick `task_due` (job_registry, Logs > Job
-- runs) calls it through jobs.service.ts; it does nothing before 07:00 local time, so the notices land in the
-- morning, and it is safe to repeat: one notice per (person, task, due date, lead day) for task_due and one per
-- (person, task, due date) for task_overdue.
-- WHO. task_instances.due_date in the open states (open, entry, in_review, in_approval): the person holding the
-- task (ball_in_court_user_id), only when active, not break-glass and in scope of the task's region. A task with
-- no holder tells nobody here; the idle-task alert and the no-holder path already cover unheld work.
-- SETTINGS (setting `tasks.due_reminder`, OFF by default): {enabled, lead_days[] (0..90, up to 6 values), overdue
-- (whether a past-due task gets the overdue notice)}. Absent or invalid values fall back to off / [3, 1, 0] / true.
-- GOVERNED. Kinds 'task_due' (ord 71) and 'task_overdue' (ord 72) join notif_catalogue() (0145), so the policy
-- gate (0530) governs them: the policy switch, the type x channel matrix, the rate cap; the personal layer (0583)
-- holds them in quiet hours. The notices are written with a plain INSERT, like due_date_alerts (1570): the one
-- writer notify() dedupes per (person, kind, task), which would swallow the 3-day notice once the 1-day notice
-- exists; the table triggers still apply the policy, the personal layer and the column fanout to every row written.
-- The two kinds also join outbound_event_kinds() (1575), so an outbound destination can listen to them.
-- Deep link: /tasks/{id} with a #task-due- / #task-overdue- anchor that makes each lead day distinct.
-- Mirror: apps/api/prisma/migrations/9620_task_due_reminder/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('tasks.due_reminder', '{"enabled": false, "lead_days": [3, 1, 0], "overdue": true}'::jsonb,
        'Task due reminder (9620): direct due/overdue notice to the task holder. OFF by default; enabled, lead_days and overdue are edited by a System Admin.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION task_due_notify(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := coalesce((SELECT s.value FROM public.settings s WHERE s.key = 'tasks.due_reminder'), '{}'::jsonb);
  tz text := current_setting('TimeZone');
  today date := (p_now AT TIME ZONE tz)::date;
  leads integer[] := ARRAY[3, 1, 0];
  overdue_on boolean := true;
  n integer := 0; k integer;
  old_regions text := coalesce(current_setting('app.region_ids', true), '');
BEGIN
  IF CASE WHEN (cfg ->> 'enabled') ~ '^(true|false)$' THEN (cfg ->> 'enabled')::boolean ELSE false END IS NOT TRUE THEN RETURN 0; END IF;
  IF extract(hour FROM p_now AT TIME ZONE tz) < 7 THEN RETURN 0; END IF;
  IF jsonb_typeof(cfg -> 'lead_days') = 'array' THEN
    SELECT coalesce(array_agg(v::integer), ARRAY[3, 1, 0]) INTO leads
    FROM jsonb_array_elements_text(cfg -> 'lead_days') v
    WHERE v ~ '^[0-9]{1,2}$' AND v::integer <= 90;
  END IF;
  IF (cfg ->> 'overdue') ~ '^(true|false)$' THEN overdue_on := (cfg ->> 'overdue')::boolean; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  -- due within a lead day: one notice per (person, task, due date, lead day)
  INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
  SELECT DISTINCT t.ball_in_court_user_id, 'in_app'::public."NotifyChannel", 'task_due', 'Your task is due',
         public.wf_label(t.id) || ': ' || CASE (t.due_date - today) WHEN 0 THEN 'due today' WHEN 1 THEN 'due tomorrow' ELSE 'due in ' || (t.due_date - today)::text || ' days' END || ' (' || t.due_date::text || ').',
         t.id, '/tasks/' || t.id::text || '#task-due-' || t.id::text || '-' || t.due_date::text || '-' || (t.due_date - today)::text,
         t.region_id, 'sites'
  FROM public.task_instances t
  JOIN public.users u ON u.id = t.ball_in_court_user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE t.due_date IS NOT NULL AND t.ball_in_court_user_id IS NOT NULL
    AND t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
    AND (t.due_date - today) = ANY (leads)
    AND public.wf_user_in_scope(t.ball_in_court_user_id, t.region_id)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = t.ball_in_court_user_id AND nt.kind = 'task_due'
                    AND nt.link = '/tasks/' || t.id::text || '#task-due-' || t.id::text || '-' || t.due_date::text || '-' || (t.due_date - today)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  -- past due: one notice per (person, task, due date)
  IF overdue_on THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link, region_id, module_key)
    SELECT DISTINCT t.ball_in_court_user_id, 'in_app'::public."NotifyChannel", 'task_overdue', 'Your task is overdue',
           public.wf_label(t.id) || ': was due ' || t.due_date::text || ' (' || (today - t.due_date)::text || ' days ago).',
           t.id, '/tasks/' || t.id::text || '#task-overdue-' || t.id::text || '-' || t.due_date::text,
           t.region_id, 'sites'
    FROM public.task_instances t
    JOIN public.users u ON u.id = t.ball_in_court_user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE t.due_date IS NOT NULL AND t.ball_in_court_user_id IS NOT NULL
      AND t.state::text IN ('open', 'entry', 'in_review', 'in_approval')
      AND t.due_date < today
      AND public.wf_user_in_scope(t.ball_in_court_user_id, t.region_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = t.ball_in_court_user_id AND nt.kind = 'task_overdue'
                      AND nt.link = '/tasks/' || t.id::text || '#task-overdue-' || t.id::text || '-' || t.due_date::text);
    GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  END IF;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

GRANT SELECT ON task_instances, users, notifications TO pmis_definer;
GRANT INSERT ON notifications TO pmis_definer;

DO $$
BEGIN
  ALTER FUNCTION task_due_notify(timestamptz) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION task_due_notify(timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION task_due_notify(timestamptz) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION task_due_notify(timestamptz) TO pmis_app;
  END IF;
END $$;

-- The two kinds join the governed catalogue (0145): ord 71 and 72 (ord 70 is the due_date kind of #1605).
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''task_due''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (71, ''task_due'', ''tasks'', ''Task due soon'', ''اقتراب موعد استحقاق المهمة'', ''task_due'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''task_overdue''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (72, ''task_overdue'', ''tasks'', ''Task overdue'', ''مهمة متأخرة عن موعدها'', ''task_overdue'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

-- The hourly tick, switchable by a System Admin in Logs > Job runs (1097); a missing row means ON.
INSERT INTO job_registry (code, label_en, label_ar, cadence)
VALUES ('task_due', 'Task due reminders', 'تذكير بموعد استحقاق المهام', 'hourly')
ON CONFLICT (code) DO NOTHING;

-- An outbound destination can listen to the two kinds (1575 pattern, idempotent).
DO $$
DECLARE def text; kinds text := 'task_due,task_overdue'; k text; extra text := '';
BEGIN
  def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
  FOREACH k IN ARRAY string_to_array(kinds, ',') LOOP
    IF position(quote_literal(k) IN def) = 0 THEN extra := extra || ', ' || quote_literal(k); END IF;
  END LOOP;
  IF extra <> '' THEN
    IF position(']::text[]' IN def) = 0 THEN RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
    EXECUTE replace(def, ']::text[]', extra || ']::text[]');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('task_due_reminder_applied', 'workflow', NULL, jsonb_build_object('function', 'task_due_notify(timestamptz), definer-owned, pmis_app may execute', 'kinds', 'task_due, task_overdue', 'setting', 'tasks.due_reminder'),
        'Task due reminder (migration 9620): direct due/overdue notice to the task holder; off by default, notify only.');
