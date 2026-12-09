-- 0830: Time tracking, timer and weekly timesheet (N-056). Mirror: apps/api/prisma/migrations/0830_time_tracking/migration.sql (kept byte-identical).
--
-- Additive and personal. A person starts and stops a timer on a task they can see, or adds a time entry by hand, and reads their own weekly sheet. Nobody else sees an
-- entry: this adds no way to read another person's time and widens no permission. The tracking is OFF until a System Admin turns it on (Settings > Workflow > Time tracking).
-- An entry is never deleted: "remove" hides it (is_active = false). The API checks first that the task is visible to the caller (the task rows are under region security).
--   1. Setting time.tracking = {"enabled": false, "edit_days": 14, "max_day_minutes": 960}, guarded like 0402, with time_tracking_state() and admin_set_time_tracking()
--      (System Admin, reason, If-Match, audit time_tracking_update).
--   2. time_entries: the person's own rows; one running timer per person; minutes 1 to 1440; the day total stays within max_day_minutes for manual entries and edits.
--   3. time_list, time_start, time_stop, time_add, time_update, time_void.
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('time.tracking', '{"enabled": false, "edit_days": 14, "max_day_minutes": 960}'::jsonb, 'N-056 (0830): time tracking. Changed only through admin_set_time_tracking.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_time_tracking ON settings;
DROP TRIGGER IF EXISTS b_settings_time_tracking_update ON settings;
DROP TRIGGER IF EXISTS b_settings_time_tracking_delete ON settings;
CREATE TRIGGER b_settings_time_tracking BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'time.tracking') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_time_tracking_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'time.tracking' OR NEW.key = 'time.tracking') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_time_tracking_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'time.tracking') EXECUTE FUNCTION settings_guarded_keys();

-- The stored value, made safe: a wrong shape or an out-of-range number reads as its default.
CREATE OR REPLACE FUNCTION time_tracking_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d numeric; m numeric;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'time.tracking';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  d := CASE WHEN jsonb_typeof(v -> 'edit_days') = 'number' THEN (v ->> 'edit_days')::numeric END;
  m := CASE WHEN jsonb_typeof(v -> 'max_day_minutes') = 'number' THEN (v ->> 'max_day_minutes')::numeric END;
  RETURN jsonb_build_object(
    'enabled', coalesce(jsonb_typeof(v -> 'enabled') = 'boolean' AND (v ->> 'enabled')::boolean, false),
    'edit_days', CASE WHEN d = trunc(d) AND d BETWEEN 1 AND 90 THEN d::int ELSE 14 END,
    'max_day_minutes', CASE WHEN m = trunc(m) AND m BETWEEN 60 AND 1440 THEN m::int ELSE 960 END);
END $$;

CREATE OR REPLACE FUNCTION time_tracking_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'time.tracking';
  RETURN public.time_tracking_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('time.tracking'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION admin_set_time_tracking(p_enabled boolean, p_edit_days integer, p_max_day_minutes integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the time tracking settings.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wfe_err1('/enabled', 'required', 'Say whether time tracking is on.'); END IF;
  IF p_edit_days IS NULL OR p_edit_days NOT BETWEEN 1 AND 90 THEN PERFORM public.wfe_err1('/edit_days', 'out_of_range', 'Use a value from 1 to 90.'); END IF;
  IF p_max_day_minutes IS NULL OR p_max_day_minutes NOT BETWEEN 60 AND 1440 THEN PERFORM public.wfe_err1('/max_day_minutes', 'out_of_range', 'Use a value from 60 to 1440.'); END IF;
  clean := jsonb_build_object('enabled', p_enabled, 'edit_days', p_edit_days, 'max_day_minutes', p_max_day_minutes);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('time.tracking', '{"enabled": false, "edit_days": 14, "max_day_minutes": 960}'::jsonb, 'N-056 (0830): time tracking. Changed only through admin_set_time_tracking.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'time.tracking' FOR UPDATE;
  cur := public.time_tracking_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.time_tracking_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the time tracking settings in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'time.tracking';
  res := public.time_tracking_state();
  PERFORM public.log_audit_write('time_tracking_update', 'setting', 'time.tracking', before, clean, btrim(p_reason));
  RETURN res;
END $$;

CREATE TABLE time_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  task_id     uuid NOT NULL REFERENCES task_instances(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  work_date   date NOT NULL,
  started_at  timestamptz,
  ended_at    timestamptz,
  minutes     integer CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 1440),
  note        text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  source      text NOT NULL CHECK (source IN ('timer', 'manual')),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((ended_at IS NULL AND minutes IS NULL AND source = 'timer' AND started_at IS NOT NULL) OR (minutes IS NOT NULL))
);
CREATE UNIQUE INDEX time_entries_one_running ON time_entries (user_id) WHERE ended_at IS NULL AND minutes IS NULL AND is_active;
CREATE INDEX time_entries_user_date ON time_entries (user_id, work_date) WHERE is_active;

ALTER TABLE time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE time_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON time_entries FOR SELECT USING (app_is_seeding() OR user_id = app_actor());
CREATE POLICY rls_seed_write ON time_entries FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION time_entry_json(e public.time_entries) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', e.id, 'task_id', e.task_id, 'work_date', to_char(e.work_date, 'YYYY-MM-DD'),
    'started_at', CASE WHEN e.started_at IS NULL THEN NULL ELSE to_char(e.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
    'ended_at', CASE WHEN e.ended_at IS NULL THEN NULL ELSE to_char(e.ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') END,
    'minutes', e.minutes, 'note', e.note, 'source', e.source, 'running', (e.ended_at IS NULL AND e.minutes IS NULL))
$$;

-- p_from and p_to: dates, at most 100 days apart. The caller's own active entries, newest first, at most 1000.
CREATE OR REPLACE FUNCTION time_list(p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 100 THEN PERFORM public.sv_fail('validation_failed', 'Give a period of 100 days at most.'); END IF;
  RETURN coalesce((SELECT jsonb_agg(public.time_entry_json(e) ORDER BY e.work_date DESC, e.created_at DESC)
                     FROM (SELECT * FROM public.time_entries x WHERE x.user_id = a AND x.is_active AND (x.work_date BETWEEN p_from AND p_to OR (x.ended_at IS NULL AND x.minutes IS NULL)) ORDER BY x.work_date DESC, x.created_at DESC LIMIT 1000) e), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION time_start(p_task uuid, p_date date, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.time_tracking_value(); n text := btrim(coalesce(p_note, '')); e public.time_entries%ROWTYPE;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN PERFORM public.sv_fail('invalid_transition', 'Time tracking is off.'); END IF;
  IF p_task IS NULL OR p_date IS NULL THEN PERFORM public.sv_fail('validation_failed', 'Give the task and the date.'); END IF;
  IF abs(p_date - (now() AT TIME ZONE 'UTC')::date) > 1 THEN PERFORM public.sv_fail('validation_failed', 'The date must be today.'); END IF;
  IF char_length(n) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A note has 200 characters at most.'); END IF;
  IF EXISTS (SELECT 1 FROM public.time_entries x WHERE x.user_id = a AND x.is_active AND x.ended_at IS NULL AND x.minutes IS NULL) THEN
    PERFORM public.sv_fail('invalid_transition', 'A timer is already running. Stop it first.');
  END IF;
  INSERT INTO public.time_entries (user_id, task_id, work_date, started_at, source, note) VALUES (a, p_task, p_date, clock_timestamp(), 'timer', n) RETURNING * INTO e;
  RETURN public.time_entry_json(e);
END $$;

-- Stops the running timer. The minutes are rounded up (at least 1) and never more than the daily maximum.
CREATE OR REPLACE FUNCTION time_stop(p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.time_tracking_value(); e public.time_entries%ROWTYPE; mins integer; n text := btrim(coalesce(p_note, ''));
BEGIN
  IF char_length(n) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A note has 200 characters at most.'); END IF;
  SELECT * INTO e FROM public.time_entries x WHERE x.user_id = a AND x.is_active AND x.ended_at IS NULL AND x.minutes IS NULL FOR UPDATE;
  IF e.id IS NULL THEN PERFORM public.sv_fail('not_found', 'No timer is running.'); END IF;
  mins := least((cfg ->> 'max_day_minutes')::int, greatest(1, ceil(extract(epoch FROM (clock_timestamp() - e.started_at)) / 60.0)::int));
  UPDATE public.time_entries x SET ended_at = clock_timestamp(), minutes = mins, note = CASE WHEN n = '' THEN x.note ELSE n END WHERE x.id = e.id RETURNING * INTO e;
  RETURN public.time_entry_json(e);
END $$;

CREATE OR REPLACE FUNCTION time_add(p_task uuid, p_date date, p_minutes integer, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.time_tracking_value(); n text := btrim(coalesce(p_note, '')); e public.time_entries%ROWTYPE; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  IF NOT (cfg ->> 'enabled')::boolean THEN PERFORM public.sv_fail('invalid_transition', 'Time tracking is off.'); END IF;
  IF p_task IS NULL OR p_date IS NULL OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 1440 THEN PERFORM public.sv_fail('validation_failed', 'Give the task, the date and 1 to 1440 minutes.'); END IF;
  IF p_date > today + 1 THEN PERFORM public.sv_fail('validation_failed', 'The date cannot be in the future.'); END IF;
  IF p_date < today - (cfg ->> 'edit_days')::int THEN PERFORM public.sv_fail('validation_failed', format('Time can be added for the last %s days only.', cfg ->> 'edit_days')); END IF;
  IF char_length(n) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A note has 200 characters at most.'); END IF;
  IF coalesce((SELECT sum(x.minutes) FROM public.time_entries x WHERE x.user_id = a AND x.is_active AND x.work_date = p_date), 0) + p_minutes > (cfg ->> 'max_day_minutes')::int THEN
    PERFORM public.sv_fail('validation_failed', format('A day can hold %s minutes at most.', cfg ->> 'max_day_minutes'));
  END IF;
  INSERT INTO public.time_entries (user_id, task_id, work_date, minutes, source, note) VALUES (a, p_task, p_date, p_minutes, 'manual', n) RETURNING * INTO e;
  RETURN public.time_entry_json(e);
END $$;

CREATE OR REPLACE FUNCTION time_update(p_id uuid, p_minutes integer, p_note text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.time_tracking_value(); n text := btrim(coalesce(p_note, '')); e public.time_entries%ROWTYPE; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  SELECT * INTO e FROM public.time_entries x WHERE x.id = p_id AND x.user_id = a AND x.is_active FOR UPDATE;
  IF e.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The entry does not exist.'); END IF;
  IF e.minutes IS NULL THEN PERFORM public.sv_fail('invalid_transition', 'Stop the timer first.'); END IF;
  IF e.work_date < today - (cfg ->> 'edit_days')::int THEN PERFORM public.sv_fail('invalid_transition', format('An entry older than %s days cannot be changed.', cfg ->> 'edit_days')); END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 1440 THEN PERFORM public.sv_fail('validation_failed', 'Give 1 to 1440 minutes.'); END IF;
  IF char_length(n) > 200 THEN PERFORM public.sv_fail('validation_failed', 'A note has 200 characters at most.'); END IF;
  IF coalesce((SELECT sum(x.minutes) FROM public.time_entries x WHERE x.user_id = a AND x.is_active AND x.work_date = e.work_date AND x.id <> e.id), 0) + p_minutes > (cfg ->> 'max_day_minutes')::int THEN
    PERFORM public.sv_fail('validation_failed', format('A day can hold %s minutes at most.', cfg ->> 'max_day_minutes'));
  END IF;
  UPDATE public.time_entries x SET minutes = p_minutes, note = n WHERE x.id = e.id RETURNING * INTO e;
  RETURN public.time_entry_json(e);
END $$;

-- "Remove" hides the entry (never deleted) while it is inside the edit window. A running timer is stopped first.
CREATE OR REPLACE FUNCTION time_void(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.sv_actor(); cfg jsonb := public.time_tracking_value(); e public.time_entries%ROWTYPE; today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  SELECT * INTO e FROM public.time_entries x WHERE x.id = p_id AND x.user_id = a AND x.is_active FOR UPDATE;
  IF e.id IS NULL THEN PERFORM public.sv_fail('not_found', 'The entry does not exist.'); END IF;
  IF e.minutes IS NULL THEN PERFORM public.sv_fail('invalid_transition', 'Stop the timer first.'); END IF;
  IF e.work_date < today - (cfg ->> 'edit_days')::int THEN PERFORM public.sv_fail('invalid_transition', format('An entry older than %s days cannot be changed.', cfg ->> 'edit_days')); END IF;
  UPDATE public.time_entries x SET is_active = false WHERE x.id = e.id RETURNING * INTO e;
  RETURN public.time_entry_json(e);
END $$;

DO $$
BEGIN
  ALTER TABLE time_entries OWNER TO pmis_definer;
  ALTER FUNCTION time_tracking_value() OWNER TO pmis_definer;
  ALTER FUNCTION time_tracking_state() OWNER TO pmis_definer;
  ALTER FUNCTION admin_set_time_tracking(boolean, integer, integer, text, integer) OWNER TO pmis_definer;
  ALTER FUNCTION time_entry_json(public.time_entries) OWNER TO pmis_definer;
  ALTER FUNCTION time_list(date, date) OWNER TO pmis_definer;
  ALTER FUNCTION time_start(uuid, date, text) OWNER TO pmis_definer;
  ALTER FUNCTION time_stop(text) OWNER TO pmis_definer;
  ALTER FUNCTION time_add(uuid, date, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION time_update(uuid, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION time_void(uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION time_tracking_value(), time_tracking_state(), admin_set_time_tracking(boolean, integer, integer, text, integer), time_entry_json(public.time_entries),
    time_list(date, date), time_start(uuid, date, text), time_stop(text), time_add(uuid, date, integer, text), time_update(uuid, integer, text), time_void(uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION time_tracking_value(), time_tracking_state(), admin_set_time_tracking(boolean, integer, integer, text, integer), time_entry_json(public.time_entries),
    time_list(date, date), time_start(uuid, date, text), time_stop(text), time_add(uuid, date, integer, text), time_update(uuid, integer, text), time_void(uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON time_entries TO pmis_app;
    GRANT EXECUTE ON FUNCTION time_tracking_state(), admin_set_time_tracking(boolean, integer, integer, text, integer), time_list(date, date), time_start(uuid, date, text), time_stop(text),
      time_add(uuid, date, integer, text), time_update(uuid, integer, text), time_void(uuid) TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): personal data, KEPT with saved_views. Patch the accumulating function idempotently (0361 pattern).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''time_entries''' IN def) = 0 THEN
    IF position('''saved_views''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''saved_views''', '''saved_views'', ''time_entries''');
  END IF;
  EXECUTE def;
END $$;

GRANT SELECT, UPDATE ON public.time_entries TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('time_tracking_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'time.tracking', 'read', 'time_tracking_state', 'write', 'admin_set_time_tracking', 'audit', jsonb_build_array('time_tracking_update')),
        'N-056: time tracking, off by default (migration 0830).');
