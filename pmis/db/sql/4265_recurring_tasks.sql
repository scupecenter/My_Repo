-- 4265_recurring_tasks (FT-04, features best-practice review 2026-12-05): a task that resets on a schedule, with its checklist, assignees and dates intact.
-- Mirror: db/sql/4265_recurring_tasks.sql (kept identical).
--
-- WHAT THIS ADDS (and nothing else):
--   1. recurring_tasks: one rule per workflow task (a task has at most one rule, so two rules can never reset it twice).
--      frequency daily | weekly | monthly, interval, weekdays (weekly, ISO 1-7), day_of_month (monthly), anchor_date (the first
--      next_run_at: the weekly/monthly arithmetic is anchored here), next_run_at, last_run_at, cycles, active.
--   2. recurring_next_after(...): the next run date after a date, for one rule. Daily steps interval days; weekly steps in
--      interval-week blocks from the anchor on the listed weekdays; monthly steps interval months on day_of_month (clamped to the
--      end of short months).
--   3. recurring_tasks_tick(): the hourly job door (no actor: jobs run without a session). For every due active rule whose task is
--      in a terminal state (approved, na, skipped) it resets the task to open with its dates shifted forward by the period, its
--      checklist unticked, and the rule advanced to its next run. A task still open is left alone: the reset never wipes work in
--      progress, and the rule fires the hour the task reaches a terminal state. Returns the number of tasks reset.
--      A task instance cannot be DUPLICATED for the same site: task_instances is unique on (site_id, task_def_id). The reset is
--      the only safe shape; a duplicate would need a new task definition per instance, which is a workflow change, not this PR.
--   4. recurring_task_save / recurring_task_delete / recurring_task_run / recurring_tasks_list: the audited admin doors. Writing
--      needs the sites edit right in the task's region (the right that edits the task); reading follows the sites view scope.
--   5. The job_registry row ('recurring_tasks', hourly): the scheduler registry (1097) gains the tick, switchable off like the others.
--   6. The table is a KEEP row in data_reset_plan() (patched in place, 0890 pattern): a recurrence rule belongs to its task.
-- What it does NOT add: no automation builder (I-1 stays the owner of that; this is only the user-facing recurring-task feature),
-- no duplicate instances (see 3), no per-task notification on reset (the task re-opens and the normal assignment notices apply).
-- Additive. SAFE TO REPEAT.

CREATE TABLE IF NOT EXISTS public.recurring_tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id       uuid NOT NULL UNIQUE REFERENCES public.task_instances (id) ON DELETE CASCADE,
  region_id     integer NOT NULL,
  frequency     text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  interval      integer NOT NULL CHECK (interval BETWEEN 1 AND 30),
  weekdays      integer[] NOT NULL DEFAULT '{}' CHECK (weekdays <@ ARRAY[1,2,3,4,5,6,7]),
  day_of_month  integer CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 31),
  anchor_date   date NOT NULL,
  next_run_at   date NOT NULL,
  last_run_at   timestamptz,
  cycles        integer NOT NULL DEFAULT 0 CHECK (cycles >= 0),
  active        boolean NOT NULL DEFAULT true,
  version       integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by    uuid NOT NULL REFERENCES users (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    uuid REFERENCES users (id),
  CHECK ((frequency = 'weekly') = (cardinality(weekdays) > 0)),
  CHECK ((frequency = 'monthly') = (day_of_month IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS recurring_tasks_due ON public.recurring_tasks (next_run_at) WHERE active;
CREATE INDEX IF NOT EXISTS recurring_tasks_task ON public.recurring_tasks (task_id);
COMMENT ON TABLE public.recurring_tasks IS '4265: one recurrence rule per workflow task. The hourly tick resets a due task in a terminal state to open, dates shifted, checklist unticked.';
REVOKE ALL ON public.recurring_tasks FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.recurring_tasks TO pmis_definer;

CREATE OR REPLACE FUNCTION public.recurring_guarded() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_in_admin_path() THEN
    RAISE EXCEPTION 'permission denied: recurring-task rules change only through their audited functions (migration 4265)' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_recurring_tasks_guarded ON public.recurring_tasks;
CREATE TRIGGER b_recurring_tasks_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.recurring_tasks FOR EACH ROW EXECUTE FUNCTION public.recurring_guarded();

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. The next run date after a date, for one rule
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.recurring_next_after(p_frequency text, p_interval integer, p_weekdays integer[],
  p_day_of_month integer, p_anchor date, p_from date) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE d date; k integer; y integer; m integer; cand date; dim integer;
BEGIN
  IF p_frequency = 'daily' THEN
    RETURN p_from + p_interval;
  ELSIF p_frequency = 'weekly' THEN
    d := p_anchor;
    FOR k IN 0..(p_interval * 7 * 4 + 7) LOOP
      cand := p_anchor + k;
      IF cand > p_from AND extract(dow FROM cand)::integer <> 0 AND (extract(dow FROM cand)::integer) = ANY (p_weekdays)
         AND ((cand - p_anchor) / 7) % p_interval = 0 THEN RETURN cand; END IF;
      IF cand > p_from AND extract(dow FROM cand)::integer = 0 AND 7 = ANY (p_weekdays)
         AND ((cand - p_anchor) / 7) % p_interval = 0 THEN RETURN cand; END IF;
    END LOOP;
    RAISE EXCEPTION 'recurring: no weekly run found within a year';
  ELSIF p_frequency = 'monthly' THEN
    FOR k IN 0..24 LOOP
      y := extract(year FROM (p_anchor + make_interval(months => k * p_interval)))::integer;
      m := extract(month FROM (p_anchor + make_interval(months => k * p_interval)))::integer;
      dim := extract(day FROM (date_trunc('month', make_date(y, m, 1)) + interval '1 month - 1 day'))::integer;
      cand := make_date(y, m, LEAST(p_day_of_month, dim));
      IF cand > p_from THEN RETURN cand; END IF;
    END LOOP;
    RAISE EXCEPTION 'recurring: no monthly run found within two years';
  END IF;
  RAISE EXCEPTION 'recurring: unknown frequency %', p_frequency;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. The reset of one rule (shared by the tick and the manual run-now)
-- ---------------------------------------------------------------------------------------------------------------------

-- grant-gate: no actor by design (jobs run without a session): EXECUTE is granted to pmis_definer ONLY (see the grant
-- block at the end of this migration; pmis_app gets list/save/delete/run, never this). The only callers are the hourly
-- job recurring_tasks_tick and the task clone path below, both definer-owned.
CREATE OR REPLACE FUNCTION public.recurring_reset_one(p_id uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: internal helper, called only by gated recurring functions
DECLARE rule public.recurring_tasks%ROWTYPE; t public.task_instances%ROWTYPE; next_run date; shift_days integer;
BEGIN
  SELECT * INTO rule FROM public.recurring_tasks WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = rule.task_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF t.state NOT IN ('approved', 'na', 'skipped') THEN RETURN false; END IF;
  next_run := public.recurring_next_after(rule.frequency, rule.interval, rule.weekdays, rule.day_of_month, rule.anchor_date, rule.next_run_at);
  shift_days := next_run - rule.next_run_at;
  UPDATE public.task_instances SET state = 'open', current_level = 0, actual_start = NULL, actual_date = NULL,
    submitted_date = NULL, approved_date = NULL, return_count = 0, last_return_note = NULL,
    planned_date = CASE WHEN planned_date IS NULL THEN NULL ELSE planned_date + shift_days END,
    due_date = CASE WHEN due_date IS NULL THEN NULL ELSE due_date + shift_days END,
    updated_at = clock_timestamp()
  WHERE id = t.id;
  UPDATE public.task_checklist_items SET done = false, done_by = NULL, done_at = NULL WHERE task_id = t.id AND done;
  UPDATE public.recurring_tasks SET next_run_at = next_run, last_run_at = clock_timestamp(), cycles = cycles + 1,
    updated_at = clock_timestamp() WHERE id = rule.id;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.recurring_tasks_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.recurring_tasks%ROWTYPE; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM public.recurring_tasks WHERE active AND next_run_at <= CURRENT_DATE ORDER BY next_run_at, id FOR UPDATE SKIP LOCKED LOOP
    IF public.recurring_reset_one(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 3. The audited doors (the API reads and writes only through these)
-- ---------------------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.recurring_task_of(p_task uuid, p_write boolean) RETURNS public.task_instances
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('sites', 'edit');
    IF regs IS NOT NULL AND NOT (t.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  END IF;
  RETURN t;
END $$;

CREATE OR REPLACE FUNCTION public.recurring_tasks_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'view');
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'task_id', r.task_id,
      'site_id', t.site_id, 'region_id', r.region_id, 'frequency', r.frequency, 'interval', r.interval,
      'weekdays', r.weekdays, 'day_of_month', r.day_of_month, 'anchor_date', r.anchor_date, 'next_run_at', r.next_run_at,
      'last_run_at', r.last_run_at, 'cycles', r.cycles, 'active', r.active, 'version', r.version,
      'task_state', t.state, 'task_code', td.code, 'task_name', td.name_en, 'site_code', s.site_code, 'site_name', s.name)
      ORDER BY r.next_run_at, r.created_at), '[]'::jsonb)
    FROM public.recurring_tasks r
    JOIN public.task_instances t ON t.id = r.task_id
    JOIN public.task_definitions td ON td.id = t.task_def_id
    JOIN public.sites s ON s.id = t.site_id
    WHERE regs IS NULL OR r.region_id = ANY (regs)));
END $$;

CREATE OR REPLACE FUNCTION public.recurring_task_save(p_id uuid, p_task_id uuid, p_frequency text, p_interval integer,
  p_weekdays integer[], p_day_of_month integer, p_next_run_at date, p_active boolean, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.task_instances; cur public.recurring_tasks%ROWTYPE; before jsonb; after jsonb; rid uuid;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  t := public.recurring_task_of(p_task_id, true);
  IF p_frequency NOT IN ('daily', 'weekly', 'monthly') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'daily, weekly or monthly.')); END IF;
  IF p_interval IS NULL OR p_interval NOT BETWEEN 1 AND 30 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'An interval of 1 to 30.')); END IF;
  IF p_frequency = 'weekly' AND (p_weekdays IS NULL OR cardinality(p_weekdays) = 0) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Weekly needs at least one weekday.')); END IF;
  IF p_frequency <> 'weekly' AND p_weekdays IS NOT NULL AND cardinality(p_weekdays) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Weekdays are only for weekly.')); END IF;
  IF p_frequency = 'monthly' AND (p_day_of_month IS NULL OR p_day_of_month NOT BETWEEN 1 AND 31) THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Monthly needs a day of the month, 1 to 31.')); END IF;
  IF p_frequency <> 'monthly' AND p_day_of_month IS NOT NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A day of the month is only for monthly.')); END IF;
  IF p_next_run_at IS NULL OR p_next_run_at < CURRENT_DATE THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The next run is today or later.')); END IF;
  IF p_active IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'active is required.')); END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO cur FROM public.recurring_tasks WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF cur.task_id <> p_task_id THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A rule stays on its task.')); END IF;
    IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This rule changed. Reload and try again.')); END IF;
    before := jsonb_build_object('frequency', cur.frequency, 'interval', cur.interval, 'next_run_at', cur.next_run_at, 'active', cur.active, 'version', cur.version);
    UPDATE public.recurring_tasks SET frequency = p_frequency, interval = p_interval,
      weekdays = CASE WHEN p_frequency = 'weekly' THEN p_weekdays ELSE '{}' END,
      day_of_month = CASE WHEN p_frequency = 'monthly' THEN p_day_of_month ELSE NULL END,
      anchor_date = p_next_run_at, next_run_at = p_next_run_at, active = p_active, version = version + 1,
      updated_at = clock_timestamp(), updated_by = public.app_actor() WHERE id = p_id;
    rid := p_id;
  ELSE
    IF p_version IS NOT NULL AND p_version <> 0 THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This rule changed. Reload and try again.')); END IF;
    IF EXISTS (SELECT 1 FROM public.recurring_tasks WHERE task_id = p_task_id) THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This task already has a recurrence rule.')); END IF;
    before := NULL;
    INSERT INTO public.recurring_tasks (task_id, region_id, frequency, interval, weekdays, day_of_month, anchor_date, next_run_at, active, created_by, updated_by)
    VALUES (p_task_id, t.region_id, p_frequency, p_interval, CASE WHEN p_frequency = 'weekly' THEN p_weekdays ELSE '{}' END,
      CASE WHEN p_frequency = 'monthly' THEN p_day_of_month ELSE NULL END, p_next_run_at, p_next_run_at, p_active, public.app_actor(), public.app_actor())
    RETURNING id INTO rid;
  END IF;
  SELECT * INTO cur FROM public.recurring_tasks WHERE id = rid;
  after := jsonb_build_object('id', cur.id, 'task_id', cur.task_id, 'frequency', cur.frequency, 'interval', cur.interval,
    'weekdays', cur.weekdays, 'day_of_month', cur.day_of_month, 'anchor_date', cur.anchor_date, 'next_run_at', cur.next_run_at,
    'active', cur.active, 'version', cur.version);
  PERFORM public.log_audit_write('recurring_task_save', 'recurring_task', rid::text, before, after, btrim(p_reason));
  RETURN after;
END $$;

CREATE OR REPLACE FUNCTION public.recurring_task_delete(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.recurring_tasks%ROWTYPE;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.recurring_tasks WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.recurring_task_of(cur.task_id, true);
  DELETE FROM public.recurring_tasks WHERE id = p_id;
  PERFORM public.log_audit_write('recurring_task_delete', 'recurring_task', p_id::text,
    jsonb_build_object('task_id', cur.task_id, 'frequency', cur.frequency, 'next_run_at', cur.next_run_at), NULL, btrim(p_reason));
  RETURN jsonb_build_object('deleted', true, 'id', p_id);
END $$;

CREATE OR REPLACE FUNCTION public.recurring_task_run(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.recurring_tasks%ROWTYPE; t public.task_instances; reset boolean;
BEGIN
  SELECT * INTO cur FROM public.recurring_tasks WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  t := public.recurring_task_of(cur.task_id, true);
  IF NOT cur.active THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This rule is switched off.')); END IF;
  reset := public.recurring_reset_one(cur.id);
  IF NOT reset THEN PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'The task is not finished yet: only an approved, skipped or n/a task resets.')); END IF;
  SELECT * INTO cur FROM public.recurring_tasks WHERE id = p_id;
  RETURN jsonb_build_object('id', cur.id, 'task_id', cur.task_id, 'task_state', 'open', 'next_run_at', cur.next_run_at, 'cycles', cur.cycles);
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The scheduler registry row and the data reset decision
-- ---------------------------------------------------------------------------------------------------------------------

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('recurring_tasks', 'Recurring task resets', 'إعادة تعيين المهام المتكررة', 'hourly')
ON CONFLICT (code) DO NOTHING;

DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('recurring_tasks' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''recurring_tasks'', ');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.recurring_tasks TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['recurring_guarded()', 'recurring_next_after(text,integer,integer[],integer,date,date)',
      'recurring_reset_one(uuid)', 'recurring_tasks_tick()', 'recurring_task_of(uuid,boolean)', 'recurring_tasks_list()',
      'recurring_task_save(uuid,uuid,text,integer,integer[],integer,date,boolean,text,integer)', 'recurring_task_delete(uuid,text)',
      'recurring_task_run(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION recurring_tasks_list(),
      recurring_task_save(uuid, uuid, text, integer, integer[], integer, date, boolean, text, integer),
      recurring_task_delete(uuid, text), recurring_task_run(uuid) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('recurring_tasks_applied', 'workflow', NULL,
        jsonb_build_object('table', 'recurring_tasks', 'tick', 'recurring_tasks_tick', 'cadence', 'hourly'),
        'FT-04: recurring tasks (migration 4265).');
