-- 1452_time_tracking (contract 0.15.1452, ENG-12): weekly timesheets. Mirror: db/sql/1452_time_tracking.sql (kept byte-identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. time_entries: one row per person, task and day (whole minutes, 0 to 1440, optional note and billable mark).
--   2. timesheet_weeks: one row per person and week once the week is submitted (submitted, approved or returned).
--   3. Write doors, definer-owned: time_entry_set, time_week_submit, time_week_decide. The app role can only SELECT.
--   4. ui.features gets the section time_tracking (patched in place like 1076), default OFF. Every door refuses while it is off.
--   5. Rights: reading follows RLS (a person sees their own rows; a holder of the grant time.view sees the rows of the regions of that grant).
--      Deciding a week needs the existing approvals.approve right in the region of the task of the entries; no existing right widens.
-- Additive. SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.timesheet_weeks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  week_start  date NOT NULL,
  state       text NOT NULL CHECK (state IN ('submitted', 'approved', 'returned')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  decided_by  uuid REFERENCES public.users (id) ON DELETE SET NULL,
  decided_at  timestamptz,
  note        text CHECK (note IS NULL OR length(note) <= 500),
  version     integer NOT NULL DEFAULT 1,
  UNIQUE (person_id, week_start)
);

CREATE TABLE IF NOT EXISTS public.time_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  task_id     uuid NOT NULL REFERENCES public.task_instances (id) ON DELETE CASCADE,
  region_id   integer NOT NULL,
  day         date NOT NULL,
  minutes     integer CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 1440),
  note        text CHECK (note IS NULL OR length(note) <= 200),
  billable    boolean NOT NULL DEFAULT false,
  started_at  timestamptz,
  running     boolean NOT NULL DEFAULT false,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id, task_id, day),
  CHECK (running OR minutes IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS time_entries_person_day ON public.time_entries (person_id, day);
CREATE INDEX IF NOT EXISTS time_entries_task ON public.time_entries (task_id);
-- One running timer per person.
CREATE UNIQUE INDEX IF NOT EXISTS time_entries_one_running ON public.time_entries (person_id) WHERE running;

ALTER TABLE public.timesheet_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.timesheet_weeks FORCE ROW LEVEL SECURITY;
ALTER TABLE public.time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.time_entries FORCE ROW LEVEL SECURITY;

-- A person reads their own rows. A holder of time.view reads the rows of the regions of that grant (NULL regions = all regions).
CREATE OR REPLACE FUNCTION public.time_team_can_read(p_region integer) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  regs := public.wf_actor_regions('time', 'view');
  RETURN regs IS NULL OR p_region = ANY (regs);
END $$;

DROP POLICY IF EXISTS rls_select ON public.time_entries;
CREATE POLICY rls_select ON public.time_entries FOR SELECT USING (person_id = public.app_actor() OR public.time_team_can_read(region_id));
DROP POLICY IF EXISTS rls_select ON public.timesheet_weeks;
CREATE POLICY rls_select ON public.timesheet_weeks FOR SELECT USING (
  person_id = public.app_actor()
  OR EXISTS (SELECT 1 FROM public.time_entries e WHERE e.person_id = timesheet_weeks.person_id AND e.day >= timesheet_weeks.week_start AND e.day < timesheet_weeks.week_start + 7 AND public.time_team_can_read(e.region_id)));

-- The setting (ui.features, section time_tracking), with the seed values when nothing is saved.
CREATE OR REPLACE FUNCTION public.time_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', false, 'allow_timer', false, 'billable_flag', false, 'require_note', false, 'max_hours_per_day', 12, 'week_start', 'sat', 'lock_days', 7)
         || coalesce((SELECT value -> 'sections' -> 'time_tracking' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb));
END $$;

-- The week (as its first day) of a day, for the chosen week start.
CREATE OR REPLACE FUNCTION public.time_week_of(p_day date, p_ws text) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_day - ((extract(dow FROM p_day)::int - CASE p_ws WHEN 'sun' THEN 0 WHEN 'mon' THEN 1 ELSE 6 END + 7) % 7) $$;

CREATE OR REPLACE FUNCTION public.time_entry_set(p_task uuid, p_day date, p_minutes integer, p_note text, p_billable boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); t public.task_instances%ROWTYPE; regs int[]; ws date; other int; st text; nt text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_minutes IS NULL OR p_minutes < 0 OR p_minutes > 1440 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/minutes', 'code', 'invalid', 'message', 'Whole minutes, 0 to 1440.'))));
  END IF;
  ws := public.time_week_of(p_day, c ->> 'week_start');
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = ws;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  IF p_minutes = 0 THEN DELETE FROM public.time_entries WHERE person_id = me AND task_id = p_task AND day = p_day; RETURN; END IF;
  SELECT coalesce(sum(minutes), 0) INTO other FROM public.time_entries WHERE person_id = me AND day = p_day AND task_id <> p_task;
  IF other + p_minutes > (c ->> 'max_hours_per_day')::int * 60 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/minutes', 'code', 'max_per_day', 'message', 'More than the daily maximum.'))));
  END IF;
  IF (c ->> 'require_note')::boolean AND nt IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'required', 'message', 'A note is required.'))));
  END IF;
  INSERT INTO public.time_entries (person_id, task_id, region_id, day, minutes, note, billable)
  VALUES (me, p_task, t.region_id, p_day, p_minutes, nt, (c ->> 'billable_flag')::boolean AND coalesce(p_billable, false))
  ON CONFLICT (person_id, task_id, day) DO UPDATE SET minutes = EXCLUDED.minutes, note = EXCLUDED.note, billable = EXCLUDED.billable, updated_at = now();
END $$;

-- The timer (setting allow_timer): one running timer per person. Start returns the entry; a manual row for the same task and day keeps its minutes and the elapsed time is added at stop.
CREATE OR REPLACE FUNCTION public.time_timer_start(p_task uuid, p_note text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); t public.task_instances%ROWTYPE; regs int[]; ws date; st text; nt text := nullif(btrim(coalesce(p_note, '')), ''); rid uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean OR NOT (c ->> 'allow_timer')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  ws := public.time_week_of(current_date, c ->> 'week_start');
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = ws;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  IF EXISTS (SELECT 1 FROM public.time_entries WHERE person_id = me AND running) THEN PERFORM public.wf_err('timer_running'); END IF;
  INSERT INTO public.time_entries (person_id, task_id, region_id, day, minutes, note, billable, started_at, running)
  VALUES (me, p_task, t.region_id, current_date, NULL, nt, false, now(), true)
  ON CONFLICT (person_id, task_id, day) DO UPDATE SET running = true, started_at = now(), note = coalesce(EXCLUDED.note, time_entries.note), updated_at = now()
  RETURNING id INTO rid;
  RETURN rid;
END $$;

-- Stop the running timer: the elapsed whole minutes (at least 1, capped at what is left of the daily maximum) are added to the entry.
CREATE OR REPLACE FUNCTION public.time_timer_stop() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); r public.time_entries%ROWTYPE; mins int; cap int; other int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM public.time_entries WHERE person_id = me AND running;
  IF NOT FOUND THEN PERFORM public.wf_err('timer_not_running'); END IF;
  mins := greatest(1, ceil(extract(epoch FROM (now() - r.started_at)) / 60)::int);
  cap := (c ->> 'max_hours_per_day')::int * 60;
  SELECT coalesce(sum(minutes), 0) INTO other FROM public.time_entries WHERE person_id = me AND day = r.day AND id <> r.id;
  mins := least(mins, greatest(cap - other - coalesce(r.minutes, 0), 1));
  UPDATE public.time_entries SET minutes = coalesce(minutes, 0) + mins, running = false, updated_at = now() WHERE id = r.id;
END $$;

-- Read-only totals for the capacity (0666) and cost (0672) reports: hours per person, task and region in a day range. The rows the caller may not read
-- (own rows; other people need the time.view grant in the region) stay invisible, same rule as the row-level policies.
CREATE OR REPLACE FUNCTION public.time_totals(p_from date, p_to date)
RETURNS TABLE (person_id uuid, task_id uuid, region_id integer, minutes integer, billable_minutes integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.time_cfg() ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN QUERY
    SELECT e.person_id, e.task_id, e.region_id, sum(e.minutes)::int AS minutes, coalesce(sum(e.minutes) FILTER (WHERE e.billable), 0)::int AS billable_minutes
    FROM public.time_entries e
    WHERE NOT e.running AND e.minutes IS NOT NULL AND e.day >= p_from AND e.day <= p_to
      AND (e.person_id = public.app_actor() OR public.time_team_can_read(e.region_id))
    GROUP BY e.person_id, e.task_id, e.region_id;
END $$;

CREATE OR REPLACE FUNCTION public.time_week_submit(p_week_start date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); st text; n int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  IF public.time_week_of(p_week_start, c ->> 'week_start') <> p_week_start THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/week_start', 'code', 'invalid', 'message', 'Not the first day of a week.'))));
  END IF;
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = p_week_start;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  SELECT count(*) INTO n FROM public.time_entries WHERE person_id = me AND day >= p_week_start AND day < p_week_start + 7;
  IF n = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/week_start', 'code', 'empty_week', 'message', 'Nothing to submit.'))));
  END IF;
  INSERT INTO public.timesheet_weeks (person_id, week_start, state) VALUES (me, p_week_start, 'submitted')
  ON CONFLICT (person_id, week_start) DO UPDATE SET state = 'submitted', submitted_at = now(), decided_by = NULL, decided_at = NULL, note = NULL, version = public.timesheet_weeks.version + 1;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('time_week_submitted', 'timesheet_week', NULL, jsonb_build_object('person_id', me, 'week_start', p_week_start, 'entries', n), 'Timesheet submitted (ENG-12).');
END $$;

-- Approve or return a submitted week of someone else. Needs the approvals.approve right in every region the week's entries touch. A return needs a note.
CREATE OR REPLACE FUNCTION public.time_week_decide(p_person uuid, p_week_start date, p_approve boolean, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); regs int[]; w public.timesheet_weeks%ROWTYPE; nt text := nullif(btrim(coalesce(p_note, '')), ''); outside int;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_person = me THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO w FROM public.timesheet_weeks WHERE person_id = p_person AND week_start = p_week_start;
  IF NOT FOUND OR w.state <> 'submitted' THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('approvals', 'approve');
  IF regs IS NOT NULL THEN
    SELECT count(*) INTO outside FROM public.time_entries e WHERE e.person_id = p_person AND e.day >= p_week_start AND e.day < p_week_start + 7 AND NOT (e.region_id = ANY (regs));
    IF outside > 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  END IF;
  IF NOT p_approve AND nt IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'required', 'message', 'Say why the week is returned.'))));
  END IF;
  UPDATE public.timesheet_weeks SET state = CASE WHEN p_approve THEN 'approved' ELSE 'returned' END, decided_by = me, decided_at = now(), note = nt, version = version + 1
   WHERE id = w.id;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES (CASE WHEN p_approve THEN 'time_week_approved' ELSE 'time_week_returned' END, 'timesheet_week', w.id, jsonb_build_object('person_id', p_person, 'week_start', p_week_start), coalesce(nt, 'Timesheet decided (ENG-12).'));
END $$;

-- ui.features: add the section time_tracking to the seed and the validator, in place and idempotently (the pattern of migration 1076).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"time_tracking": {"enabled": false, "allow_timer": false, "billable_flag": false, "require_note": false, "max_hours_per_day": 12, "week_start": "sat", "lock_days": 7}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''time_tracking'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'time_tracking';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/time_tracking', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'allow_timer', 'billable_flag', 'require_note', 'max_hours_per_day', 'week_start', 'lock_days') THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk IN ('enabled', 'allow_timer', 'billable_flag', 'require_note') AND jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'invalid', 'true or false.');
        ELSIF kk = 'max_hours_per_day' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 1 AND 24) THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'out_of_range', '1 to 24.');
        ELSIF kk = 'lock_days' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 0 AND 30) THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'out_of_range', '0 to 30.');
        ELSIF kk = 'week_start' AND (s ->> kk) NOT IN ('sat', 'sun', 'mon') THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'invalid', 'sat, sun or mon.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"time_tracking"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/time_tracking' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.time_entries, public.timesheet_weeks TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['time_team_can_read(integer)', 'time_cfg()', 'time_entry_set(uuid, date, integer, text, boolean)', 'time_timer_start(uuid, text)', 'time_timer_stop()', 'time_totals(date, date)', 'time_week_submit(date)', 'time_week_decide(uuid, date, boolean, text)', 'ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.time_entry_set(uuid, date, integer, text, boolean), public.time_timer_start(uuid, text), public.time_timer_stop(), public.time_totals(date, date), public.time_week_submit(date), public.time_week_decide(uuid, date, boolean, text), public.time_cfg() TO pmis_app;
    -- time_team_can_read is called by the read policies, which run as the caller, so the app role needs EXECUTE (it only tells the caller about the caller's own grant).
    GRANT EXECUTE ON FUNCTION public.time_team_can_read(integer) TO pmis_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.time_entries, public.timesheet_weeks FROM pmis_app;
    GRANT SELECT ON public.time_entries, public.timesheet_weeks TO pmis_app;
  END IF;
END $$;

-- The screen in the side menu (Work > Timesheet): its key in the catalogue that validates a saved menu layout (0081). Additive; shown only while the setting is on.
INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('timesheet', 'work', 96, '1452')
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152): both tables belong to the sites part. time_entries goes with its task (ON DELETE CASCADE); timesheet_weeks is deleted with the part.
-- data_reset_plan() and data_reset_core() are accumulating functions: patch the stored text idempotently (0361 pattern), never redefine them from an old base.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''time_entries''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''time_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''timesheet_weeks'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''time_entries''' IN def) = 0 THEN
    IF position('''library_generated_docs'', ''daily_plan_rows'', ''daily_plans'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the order anchor was not found'; END IF;
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''library_generated_docs'', ''daily_plan_rows'', ''daily_plans'',', '''library_generated_docs'', ''daily_plan_rows'', ''daily_plans'', ''timesheet_weeks'',');
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ', '''team_scope_checks'', ''comment_mentions'', ''time_entries'', ');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.time_entries, public.timesheet_weeks TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('time_tracking_applied', 'workflow', NULL, jsonb_build_object('tables', jsonb_build_array('time_entries', 'timesheet_weeks'), 'ui_features', 'section time_tracking added'),
        'ENG-12 (migration 1452): weekly timesheets, default off.');
