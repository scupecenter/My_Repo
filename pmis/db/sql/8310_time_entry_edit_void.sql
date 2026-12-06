-- 8310_time_entry_edit_void (ENG-12 follow-up, port of N-056): a per-entry edit and void with audit, and the edit_days / max_day_minutes policies.
-- Mirror: db/sql/8310_time_entry_edit_void.sql (kept byte-identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. time_update(p_id, p_minutes, p_note): edits the caller's own entry (not a running timer, not a locked week, inside the edit window); audited with before and after.
--   2. time_void(p_id): removes the caller's own entry inside the edit window; the audit row keeps what was removed.
--   3. ui.features section time_tracking gains edit_days (1 to 90, default 14: how far back entries may be added, edited or voided) and
--      max_day_minutes (60 to 1440, default 960: the day-total cap for manual entries and edits, next to the existing max_hours_per_day).
--   4. time_entry_set enforces the edit window and the new cap; time_cfg() reads the two keys with their defaults.
-- Additive. SAFE TO REPEAT. No new table, no new permission key, no RLS or grant widening.

SELECT set_config('app.region_ids', '*', true);

-- The setting read, with the two new seed values.
CREATE OR REPLACE FUNCTION public.time_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('enabled', false, 'allow_timer', false, 'billable_flag', false, 'require_note', false, 'max_hours_per_day', 12, 'week_start', 'sat', 'lock_days', 7, 'edit_days', 14, 'max_day_minutes', 960)
         || coalesce((SELECT value -> 'sections' -> 'time_tracking' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb) $$;

-- The existing door, plus the edit window (also on the delete-through-zero path) and the max_day_minutes cap.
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
  IF p_day < current_date - (c ->> 'edit_days')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/day', 'code', 'edit_window', 'message', format('Time can be added for the last %s days only.', c ->> 'edit_days')))));
  END IF;
  IF p_minutes = 0 THEN DELETE FROM public.time_entries WHERE person_id = me AND task_id = p_task AND day = p_day; RETURN; END IF;
  SELECT coalesce(sum(minutes), 0) INTO other FROM public.time_entries WHERE person_id = me AND day = p_day AND task_id <> p_task;
  IF other + p_minutes > (c ->> 'max_hours_per_day')::int * 60 OR other + p_minutes > (c ->> 'max_day_minutes')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/minutes', 'code', 'max_per_day', 'message', 'More than the daily maximum.'))));
  END IF;
  IF (c ->> 'require_note')::boolean AND nt IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'required', 'message', 'A note is required.'))));
  END IF;
  INSERT INTO public.time_entries (person_id, task_id, region_id, day, minutes, note, billable)
  VALUES (me, p_task, t.region_id, p_day, p_minutes, nt, (c ->> 'billable_flag')::boolean AND coalesce(p_billable, false))
  ON CONFLICT (person_id, task_id, day) DO UPDATE SET minutes = EXCLUDED.minutes, note = EXCLUDED.note, billable = EXCLUDED.billable, updated_at = now();
END $$;

-- Edit one entry of the caller by id: the minutes and the note, inside the edit window, never a running timer, never a locked week. Audited with before and after.
CREATE OR REPLACE FUNCTION public.time_update(p_id uuid, p_minutes integer, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); e public.time_entries%ROWTYPE; ws date; st text; other int; nt text := nullif(btrim(coalesce(p_note, '')), ''); before jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO e FROM public.time_entries WHERE id = p_id AND person_id = me FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF e.running THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Stop the timer first.')); END IF;
  ws := public.time_week_of(e.day, c ->> 'week_start');
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = ws;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  IF e.day < current_date - (c ->> 'edit_days')::int THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', format('An entry older than %s days cannot be changed.', c ->> 'edit_days'))); END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 1440 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/minutes', 'code', 'invalid', 'message', 'Whole minutes, 1 to 1440.'))));
  END IF;
  IF (c ->> 'require_note')::boolean AND nt IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'required', 'message', 'A note is required.'))));
  END IF;
  SELECT coalesce(sum(minutes), 0) INTO other FROM public.time_entries WHERE person_id = me AND day = e.day AND id <> e.id;
  IF other + p_minutes > (c ->> 'max_hours_per_day')::int * 60 OR other + p_minutes > (c ->> 'max_day_minutes')::int THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/minutes', 'code', 'max_per_day', 'message', 'More than the daily maximum.'))));
  END IF;
  before := to_jsonb(e);
  UPDATE public.time_entries SET minutes = p_minutes, note = nt, updated_at = now() WHERE id = e.id RETURNING * INTO e;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('time_entry_updated', 'time_entry', e.id, jsonb_build_object('before', before, 'after', to_jsonb(e)), 'Time entry edited (8310).');
END $$;

-- Void one entry of the caller by id, inside the edit window and never a running timer: the row goes, the audit row keeps it.
CREATE OR REPLACE FUNCTION public.time_void(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb := public.time_cfg(); me uuid := public.app_actor(); e public.time_entries%ROWTYPE; ws date; st text; before jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (c ->> 'enabled')::boolean THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO e FROM public.time_entries WHERE id = p_id AND person_id = me FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF e.running THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Stop the timer first.')); END IF;
  ws := public.time_week_of(e.day, c ->> 'week_start');
  SELECT state INTO st FROM public.timesheet_weeks WHERE person_id = me AND week_start = ws;
  IF st IN ('submitted', 'approved') THEN PERFORM public.wf_err('week_locked'); END IF;
  IF e.day < current_date - (c ->> 'edit_days')::int THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', format('An entry older than %s days cannot be changed.', c ->> 'edit_days'))); END IF;
  before := to_jsonb(e);
  DELETE FROM public.time_entries WHERE id = e.id;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('time_entry_voided', 'time_entry', e.id, jsonb_build_object('entry', before), 'Time entry voided (8310).');
END $$;

-- ui.features: the section time_tracking gains edit_days and max_day_minutes in the seed and the validator, in place and idempotently (the pattern of 1452 and 1531).
DO $$
DECLARE
  def text;
  seed_marker text := '"time_tracking": {"enabled": false, ';
  seed_add text := '"time_tracking": {"enabled": false, "edit_days": 14, "max_day_minutes": 960, ';
  list_marker text := '''require_note'', ''max_hours_per_day'', ''week_start'', ''lock_days'')';
  list_add text := '''require_note'', ''max_hours_per_day'', ''week_start'', ''lock_days'', ''edit_days'', ''max_day_minutes'')';
  block_marker text := $m$        ELSIF kk = 'week_start' AND (s ->> kk) NOT IN ('sat', 'sun', 'mon') THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'invalid', 'sat, sun or mon.');$m$;
  block_add text := $b$        ELSIF kk = 'edit_days' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 1 AND 90) THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'out_of_range', '1 to 90.');
        ELSIF kk = 'max_day_minutes' AND (jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk)::numeric <> trunc((s ->> kk)::numeric) OR (s ->> kk)::numeric NOT BETWEEN 60 AND 1440) THEN errs := errs || public.reg_err_item('/sections/time_tracking/' || kk, 'out_of_range', '60 to 1440.');
$b$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"max_day_minutes"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no time_tracking section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('''edit_days''' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no time_tracking key list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no time_tracking week_start check to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['time_update(uuid, integer, text)', 'time_void(uuid)', 'time_cfg()', 'time_entry_set(uuid, date, integer, text, boolean)', 'ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.time_update(uuid, integer, text), public.time_void(uuid), public.time_cfg(), public.time_entry_set(uuid, date, integer, text, boolean) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('time_tracking_edit_void_applied', 'workflow', NULL,
        jsonb_build_object('doors', jsonb_build_array('time_update', 'time_void'), 'ui_features', 'section time_tracking gains edit_days and max_day_minutes'),
        'Port of N-056 (migration 8310): per-entry edit and void with audit, the edit window and the day cap.');
