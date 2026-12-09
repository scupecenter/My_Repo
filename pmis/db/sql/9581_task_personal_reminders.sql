-- 9581_task_personal_reminders (features review C7, contract 0.15.9581): a personal reminder on a task.
-- Mirror: apps/api/prisma/migrations/9581_task_personal_reminders/migration.sql (kept byte-identical).
--
-- WHAT. A person sets one reminder on a task for themselves: a time and an optional note. It is theirs alone — nobody else
--   sees it, it changes nothing on the task (no state, holder, date or definition), and it never blocks an approval. When the
--   time comes the hourly notification-policy tick turns it into one in-app notice (kind task_reminder, X8 of the interface
--   plan phase 8). The checklist half of C7 is the task checklist of 0887 (0.15.887), which already meets the rule
--   (not an approval condition, no change to the task definition), so this migration adds the reminder only.
--   1. task_reminders: (user_id, task_id) once, remind_at, note (1..500), sent_at (set when the notice was written).
--   2. task_reminder_get / task_reminder_set / task_reminder_clear: the caller's own row only (sv_actor), writes through the
--      doors; a set after the notice was sent re-arms it (sent_at cleared).
--   3. task_reminder_tick(p_now): the hourly step writes the due notices and stamps sent_at. In-app only, one notice per
--      firing, only to an active person. Safe to repeat.

CREATE TABLE task_reminders (
  user_id     uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  task_id     uuid NOT NULL REFERENCES task_instances(id) ON UPDATE CASCADE ON DELETE CASCADE,
  remind_at   timestamptz NOT NULL,
  note        text CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  sent_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, task_id)
);
CREATE INDEX task_reminders_due ON task_reminders (remind_at) WHERE sent_at IS NULL;

ALTER TABLE task_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_reminders FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON task_reminders FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON task_reminders FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION task_reminder_json(r public.task_reminders) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('task_id', r.task_id, 'remind_at', r.remind_at, 'note', r.note, 'sent_at', r.sent_at, 'updated_at', r.updated_at)
$$;

-- The caller's reminder on one task, or null.
CREATE OR REPLACE FUNCTION task_reminder_get(p_task_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); r public.task_reminders%ROWTYPE;
BEGIN
  SELECT * INTO r FROM public.task_reminders x WHERE x.user_id = a AND x.task_id = p_task_id;
  IF r.user_id IS NULL THEN RETURN NULL; END IF;
  RETURN public.task_reminder_json(r);
END $$;

-- Set (or move) the caller's reminder on a task. p_note NULL keeps it empty; a new time after firing re-arms the reminder.
CREATE OR REPLACE FUNCTION task_reminder_set(p_task_id uuid, p_remind_at timestamptz, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); n text := nullif(btrim(coalesce(p_note, '')), ''); r public.task_reminders%ROWTYPE;
BEGIN
  IF p_task_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_task_id) THEN PERFORM public.sv_fail('not_found', 'The task does not exist.'); END IF;
  IF p_remind_at IS NULL OR p_remind_at <= now() THEN PERFORM public.sv_fail('validation_failed', 'Give a reminder time in the future.'); END IF;
  IF p_note IS NOT NULL AND n IS NULL THEN PERFORM public.sv_fail('validation_failed', 'A note is 1 to 500 characters.'); END IF;
  INSERT INTO public.task_reminders (user_id, task_id, remind_at, note) VALUES (a, p_task_id, p_remind_at, n)
  ON CONFLICT (user_id, task_id) DO UPDATE
    SET remind_at = excluded.remind_at, note = excluded.note, updated_at = now(),
        sent_at = CASE WHEN task_reminders.remind_at IS DISTINCT FROM excluded.remind_at THEN NULL ELSE task_reminders.sent_at END
  RETURNING * INTO r;
  RETURN public.task_reminder_json(r);
END $$;

-- Remove the caller's reminder on a task. True when there was one.
CREATE OR REPLACE FUNCTION task_reminder_clear(p_task_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  DELETE FROM public.task_reminders x WHERE x.user_id = a AND x.task_id = p_task_id;
  RETURN FOUND;
END $$;

-- The hourly step (jobs.service, the same lock and transaction as the notification-policy tick): one in-app notice per due
-- reminder, then the row is stamped so it never fires twice. Only an active person is told. Returns the number written.
CREATE OR REPLACE FUNCTION task_reminder_tick(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer := 0;
BEGIN
  WITH due AS (
    SELECT x.user_id, x.task_id, x.note FROM public.task_reminders x
    JOIN public.users u ON u.id = x.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE x.sent_at IS NULL AND x.remind_at <= p_now
    FOR UPDATE OF x SKIP LOCKED
  ), fired AS (
    UPDATE public.task_reminders x SET sent_at = p_now, updated_at = p_now
    WHERE EXISTS (SELECT 1 FROM due d WHERE d.user_id = x.user_id AND d.task_id = x.task_id)
    RETURNING x.user_id, x.task_id, x.note
  ), written AS (
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT f.user_id, 'in_app', 'task_reminder', 'Reminder: ' || public.wf_label(f.task_id),
           coalesce(f.note, 'You asked to be reminded of this task.'), f.task_id, '/tasks/' || f.task_id::text
    FROM fired f
    RETURNING 1
  )
  SELECT count(*) INTO n FROM written;
  RETURN n;
END $$;

-- Ownership and grants (0166 pattern)
DO $$
BEGIN
  ALTER TABLE task_reminders OWNER TO pmis_definer;
  ALTER FUNCTION task_reminder_json(public.task_reminders) OWNER TO pmis_definer;
  ALTER FUNCTION task_reminder_get(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION task_reminder_set(uuid, timestamptz, text) OWNER TO pmis_definer;
  ALTER FUNCTION task_reminder_clear(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION task_reminder_tick(timestamptz) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION task_reminder_json(public.task_reminders), task_reminder_get(uuid), task_reminder_set(uuid, timestamptz, text), task_reminder_clear(uuid), task_reminder_tick(timestamptz) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION task_reminder_json(public.task_reminders), task_reminder_get(uuid), task_reminder_set(uuid, timestamptz, text), task_reminder_clear(uuid), task_reminder_tick(timestamptz) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON task_reminders TO sham_app;
    GRANT EXECUTE ON FUNCTION task_reminder_get(uuid), task_reminder_set(uuid, timestamptz, text), task_reminder_clear(uuid), task_reminder_tick(timestamptz) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON task_reminders TO pmis_app;
    GRANT EXECUTE ON FUNCTION task_reminder_get(uuid), task_reminder_set(uuid, timestamptz, text), task_reminder_clear(uuid), task_reminder_tick(timestamptz) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): a personal preference, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''task_reminders''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''task_reminders''');
  END IF;
  EXECUTE def;
END $$;

-- The reset owner may read and clear it (every table needs it, 0152).
GRANT SELECT, UPDATE ON public.task_reminders TO pmis_reset_owner;
