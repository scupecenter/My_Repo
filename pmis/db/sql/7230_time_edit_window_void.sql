-- 7230_time_edit_window_void (contract 0.15.7230): two additions to the weekly timesheet of ENG-12 (migration 1452). Mirror: db/sql/7230_time_edit_window_void.sql (kept byte-identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. The edit window: the setting ui.features > time_tracking > edit_days (whole days, 0 to 365, default 14; 0 means no limit). A person changes the minutes or the note of
--      their own entry only for a day inside the window (today and the edit_days days before it). Older days answer 409 edit_window_closed.
--   2. Void: time_entries gains is_active (default true) and voided_at. time_entry_void(task, day) marks the person's own entry inactive (is_active = false). It stops a running
--      timer on that entry first, and it never deletes a row. A voided entry is left out of the week, the totals, the daily maximum and the submit check; saving minutes or
--      starting the timer on the same task and day again makes the entry active again (a timer start begins from zero).
--   3. Nothing else changes: same rights, same week lock, same daily maximum, same note rule. No new role, no new permission key, nothing widens.
-- Additive. SAFE TO REPEAT. The stored text of existing functions is patched in place (anchored), never redefined from an old base.

ALTER TABLE public.time_entries ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.time_entries ADD COLUMN IF NOT EXISTS voided_at timestamptz;
CREATE INDEX IF NOT EXISTS time_entries_person_day_active ON public.time_entries (person_id, day) WHERE is_active;

-- Patch the stored text of the existing functions (marker -> replacement; skipped when the done-marker is already there).
DO $do$
DECLARE def text; rec record;
BEGIN
  FOR rec IN SELECT * FROM (VALUES
    -- the setting default
    ('public.time_cfg()', $m$'lock_days', 7)$m$, $m$'lock_days', 7, 'edit_days', 14)$m$, $m$'edit_days'$m$),
    -- entry set: the window, the active-only daily sum, and an active entry again on save
    ('public.time_entry_set(uuid, date, integer, text, boolean)',
     $m$  IF p_minutes = 0 THEN DELETE FROM public.time_entries WHERE person_id = me AND task_id = p_task AND day = p_day; RETURN; END IF;$m$,
     $m$  IF (c ->> 'edit_days')::int > 0 AND p_day < current_date - (c ->> 'edit_days')::int THEN PERFORM public.wf_err('edit_window_closed'); END IF;
  IF p_minutes = 0 THEN DELETE FROM public.time_entries WHERE person_id = me AND task_id = p_task AND day = p_day; RETURN; END IF;$m$,
     $m$edit_window_closed$m$),
    ('public.time_entry_set(uuid, date, integer, text, boolean)',
     $m$WHERE person_id = me AND day = p_day AND task_id <> p_task;$m$,
     $m$WHERE person_id = me AND day = p_day AND task_id <> p_task AND is_active;$m$,
     $m$task_id <> p_task AND is_active$m$),
    ('public.time_entry_set(uuid, date, integer, text, boolean)',
     $m$billable = EXCLUDED.billable, updated_at = now();$m$,
     $m$billable = EXCLUDED.billable, is_active = true, voided_at = NULL, updated_at = now();$m$,
     $m$voided_at = NULL$m$),
    -- timer start: a voided entry starts again from zero
    ('public.time_timer_start(uuid, text)',
     $m$DO UPDATE SET running = true, started_at = now(), note = coalesce(EXCLUDED.note, time_entries.note), updated_at = now()$m$,
     $m$DO UPDATE SET running = true, started_at = now(), note = coalesce(EXCLUDED.note, CASE WHEN time_entries.is_active THEN time_entries.note END), minutes = CASE WHEN time_entries.is_active THEN time_entries.minutes END, is_active = true, voided_at = NULL, updated_at = now()$m$,
     $m$voided_at = NULL$m$),
    -- timer stop: the daily maximum counts active entries only
    ('public.time_timer_stop()', $m$AND id <> r.id;$m$, $m$AND id <> r.id AND is_active;$m$, $m$id <> r.id AND is_active$m$),
    -- totals and submit: active entries only
    ('public.time_totals(date, date)', $m$WHERE NOT e.running AND e.minutes IS NOT NULL$m$, $m$WHERE e.is_active AND NOT e.running AND e.minutes IS NOT NULL$m$, $m$e.is_active AND NOT e.running$m$),
    ('public.time_week_submit(date)',
     $m$SELECT count(*) INTO n FROM public.time_entries WHERE person_id = me AND day >= p_week_start AND day < p_week_start + 7;$m$,
     $m$SELECT count(*) INTO n FROM public.time_entries WHERE person_id = me AND day >= p_week_start AND day < p_week_start + 7 AND is_active;$m$,
     $m$p_week_start + 7 AND is_active$m$),
    -- ui.features: the key edit_days in the seed and in the validator
    ('public.ui_features_seed()', $m$"lock_days": 7}$m$, $m$"lock_days": 7, "edit_days": 14}$m$, $m$"edit_days"$m$),
    ('public.ui_features_validate(jsonb)', $m$'week_start', 'lock_days') THEN$m$, $m$'week_start', 'lock_days', 'edit_days') THEN$m$, $m$'lock_days', 'edit_days'$m$),
    ('public.ui_features_validate(jsonb)',
     $m$        ELSIF kk = 'week_start' AND (s ->> kk) NOT IN ('sat', 'sun', 'mon')$m$,
     $m$        ELSIF kk = 'edit_days' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 0 AND 365) THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'out_of_range', '0 to 365.');
        ELSIF kk = 'week_start' AND (s ->> kk) NOT IN ('sat', 'sun', 'mon')$m$,
     $m$'0 to 365.'$m$)
  ) AS v(fn, marker, repl, done) LOOP
    def := pg_get_functiondef(rec.fn::regprocedure);
    IF position(rec.done IN def) = 0 THEN
      IF position(rec.marker IN def) = 0 THEN RAISE EXCEPTION '7230: anchor not found in %', rec.fn; END IF;
      EXECUTE replace(def, rec.marker, rec.repl);
    END IF;
  END LOOP;
END $do$;

-- Void the person's own entry of one task and day. Stops the running timer on it first (the elapsed minutes are added, as at a normal stop), then marks it inactive. Never deletes.
CREATE OR REPLACE FUNCTION public.time_entry_void(p_task uuid, p_day date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); r public.time_entries%ROWTYPE; ws date; st text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO r FROM public.time_entries WHERE person_id = me AND task_id = p_task AND day = p_day AND is_active;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ws := public.time_week_of(p_day, c ->> 'week_start');
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = ws;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  IF (c ->> 'edit_days')::int > 0 AND p_day < current_date - (c ->> 'edit_days')::int THEN PERFORM public.wf_err('edit_window_closed'); END IF;
  IF r.running THEN PERFORM public.time_timer_stop(); END IF;
  UPDATE public.time_entries SET is_active = false, voided_at = now(), updated_at = now() WHERE id = r.id;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('time_entry_voided', 'time_entry', r.id, jsonb_build_object('person_id', me, 'task_id', p_task, 'day', p_day, 'minutes', r.minutes), 'Timesheet entry voided (ENG-12).');
END $$;

DO $$
BEGIN
  ALTER FUNCTION public.time_entry_void(uuid, date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.time_entry_void(uuid, date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.time_entry_void(uuid, date) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.time_entry_void(uuid, date) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('time_edit_window_void_applied', 'workflow', NULL, jsonb_build_object('columns', jsonb_build_array('time_entries.is_active', 'time_entries.voided_at'), 'function', 'time_entry_void', 'ui_features', 'time_tracking.edit_days (default 14)'),
        'ENG-12 follow-up (migration 7230): edit window and void of an own timesheet entry; defaults keep the screen as it was.');
