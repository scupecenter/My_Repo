-- 4242_workload_record_time: workload / capacity view per person + time tracking on records (records review 2026-12-05, gap I-4; docs/plans/2026-12-05-workload-record-time.md).
--
-- The review (§5.7 items 21, 25) found no workload/team view and no time tracking on records. Time tracking already exists at TASK level
-- (1452: time_entries, weekly timesheets) and capacity planning already exists per region+skill (0666: Capacity page); what was missing is
-- the per-PERSON view across assigned records/tasks and time ON RECORDS. This migration adds it, reusing both:
--   1. record_estimates: one estimate (minutes) per record entity, set by an entry holder or an admin (reason, audit).
--   2. record_time_entries: one row per person, record and day (whole minutes, 0 to 1440, optional note); record_time_set() logs the
--      caller's own time (at most 720 record-minutes per person per day; never a future day). The caller's time on tasks stays in 1452.
--   3. record_time_summary(): estimate, logged, remaining and entries for one record.
--   4. workload_summary(p_from, p_to, p_region): per person — capacity (from the capacity.plan setting: days_per_week x utilisation,
--      default 5 days x 100%), assigned open records (ball in court) with their estimates, assigned open tasks, logged minutes (records +
--      tasks) in the window, load % and status (same bands as the Capacity page: ok <= 85, tight <= 100, over > 100). Admins see all
--      regions; anyone else sees the regions their time.view grant covers (same gate as 1452).
-- The web Workload page reads workload_summary(); the record drawer reads record_time_summary(). No trigger added; no grant, role or
-- permission key changes. Reset: both tables are 'mixed' on the record entity (kept only when the record is kept).
-- Mirror: db/sql/4242_workload_record_time.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.record_estimates (
  entity_id        uuid PRIMARY KEY,
  register_key     text NOT NULL,
  estimate_minutes integer NOT NULL CHECK (estimate_minutes BETWEEN 0 AND 100000),
  updated_by       uuid REFERENCES public.users (id),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.record_time_entries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id   uuid NOT NULL,
  register_key text NOT NULL,
  person_id   uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  day         date NOT NULL,
  minutes     integer NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  note        text CHECK (note IS NULL OR char_length(note) <= 200),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (person_id, entity_id, day)
);
CREATE INDEX IF NOT EXISTS record_time_person_day ON public.record_time_entries (person_id, day);
CREATE INDEX IF NOT EXISTS record_time_entity ON public.record_time_entries (entity_id);

ALTER TABLE public.record_estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_estimates FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.record_estimates FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
ALTER TABLE public.record_time_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_time_entries FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_seed_write ON public.record_time_entries FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

-- May the caller work on this record: an admin, its ball in court, or an entry holder of its register+region.
CREATE OR REPLACE FUNCTION public.record_time_may_work(p_record public.register_records) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_actor_is_admin('settings', 'edit')
      OR p_record.ball_in_court_user_id = public.app_actor()
      OR EXISTS (SELECT 1 FROM public.reg_entry_holders(p_record.register_key, p_record.region_id) e WHERE e.user_id = public.app_actor())
$$;

-- The estimate of a record, in minutes. Entry holder or admin, reason, audit.
CREATE OR REPLACE FUNCTION public.record_estimate_set(p_entity uuid, p_minutes integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND OR rec.state = 'voided' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.record_time_may_work(rec) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 0 AND 100000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/estimate_minutes', 'invalid', 'Whole minutes, 0 to 100000.')));
  END IF;
  SELECT to_jsonb(x) INTO before FROM public.record_estimates x WHERE x.entity_id = p_entity;
  INSERT INTO public.record_estimates (entity_id, register_key, estimate_minutes, updated_by)
  VALUES (p_entity, rec.register_key, p_minutes, public.app_actor())
  ON CONFLICT (entity_id) DO UPDATE SET estimate_minutes = EXCLUDED.estimate_minutes, updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('record_estimate_set', 'register_record', p_entity::text, before,
    jsonb_build_object('estimate_minutes', p_minutes), btrim(p_reason));
  RETURN jsonb_build_object('entity_id', p_entity, 'estimate_minutes', p_minutes);
END $$;

-- Log the caller's own time on a record. 0 minutes deletes the day's row. At most 720 record-minutes per person per day, never a future day.
CREATE OR REPLACE FUNCTION public.record_time_set(p_entity uuid, p_day date, p_minutes integer, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; me uuid := public.app_actor(); other int; nt text := nullif(btrim(coalesce(p_note, '')), '');
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND OR rec.state = 'voided' THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.record_time_may_work(rec) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF p_day IS NULL OR p_day > current_date THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/day', 'invalid', 'A day up to today.')));
  END IF;
  IF p_minutes IS NULL OR p_minutes NOT BETWEEN 0 AND 1440 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/minutes', 'invalid', 'Whole minutes, 0 to 1440.')));
  END IF;
  IF p_minutes = 0 THEN
    DELETE FROM public.record_time_entries WHERE person_id = me AND entity_id = p_entity AND day = p_day;
    RETURN jsonb_build_object('entity_id', p_entity, 'minutes', 0);
  END IF;
  SELECT coalesce(sum(minutes), 0) INTO other FROM public.record_time_entries WHERE person_id = me AND day = p_day AND entity_id <> p_entity;
  IF other + p_minutes > 720 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/minutes', 'max_per_day', 'More than 12 record-hours in a day.')));
  END IF;
  INSERT INTO public.record_time_entries (entity_id, register_key, person_id, day, minutes, note)
  VALUES (p_entity, rec.register_key, me, p_day, p_minutes, nt)
  ON CONFLICT (person_id, entity_id, day) DO UPDATE SET minutes = EXCLUDED.minutes, note = EXCLUDED.note, updated_at = now();
  RETURN jsonb_build_object('entity_id', p_entity, 'day', p_day, 'minutes', p_minutes);
END $$;

-- Estimate / logged / remaining for one record, with the per-person split.
CREATE OR REPLACE FUNCTION public.record_time_summary(p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE rec public.register_records%ROWTYPE; est int; logged int;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_time_summary: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.register_records WHERE entity_id = p_entity AND is_current;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  IF NOT public.app_region_read(rec.is_global, rec.region_id) THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such record.')); END IF;
  SELECT estimate_minutes INTO est FROM public.record_estimates WHERE entity_id = p_entity;
  SELECT coalesce(sum(minutes), 0) INTO logged FROM public.record_time_entries WHERE entity_id = p_entity;
  RETURN jsonb_build_object('entity_id', p_entity, 'estimate_minutes', est, 'logged_minutes', logged,
    'remaining_minutes', CASE WHEN est IS NULL THEN NULL ELSE greatest(est - logged, 0) END,
    'entries', (SELECT count(*) FROM public.record_time_entries WHERE entity_id = p_entity),
    'by_person', (SELECT coalesce(jsonb_agg(jsonb_build_object('person_id', e.person_id, 'display_name', u.display_name, 'minutes', e.m)), '[]'::jsonb)
                   FROM (SELECT person_id, sum(minutes) AS m FROM public.record_time_entries WHERE entity_id = p_entity GROUP BY person_id) e
                   JOIN public.users u ON u.id = e.person_id));
END $$;

-- The workload view: one row per person with work in the window or on their plate. Capacity comes from the capacity.plan setting
-- (days_per_week x utilisation, default 5 days x 100%); a week is 7 calendar days of the window.
CREATE OR REPLACE FUNCTION public.workload_summary(p_from date, p_to date, p_region integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb; dpw int; util int; weeks numeric; cap_week int;
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'workload_summary: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to', 'invalid', 'A window with to on or after from.'))); END IF;
  IF p_region IS NULL AND NOT public.app_actor_is_admin('settings', 'edit') THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'A region is required unless you are an admin.'));
  END IF;
  IF p_region IS NOT NULL AND NOT public.app_actor_is_admin('settings', 'edit') AND NOT public.time_team_can_read(p_region) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such region.'));
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'capacity.plan';
  dpw := coalesce((cfg ->> 'days_per_week')::int, 5);
  util := coalesce((cfg ->> 'utilization_pct')::int, 100);
  weeks := ceil((p_to - p_from + 1) / 7.0);
  cap_week := dpw * 8 * 60 * util / 100;
  RETURN jsonb_build_object('from', p_from, 'to', p_to, 'capacity_minutes_per_week', cap_week,
    'people', (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'person_id', p.person_id, 'display_name', u.display_name,
        'capacity_minutes', (cap_week * weeks)::int,
        'assigned_records', p.assigned_records, 'assigned_tasks', p.assigned_tasks,
        'estimate_minutes', p.estimate_minutes, 'logged_minutes', p.logged_minutes,
        'load_pct', CASE WHEN cap_week * weeks > 0 THEN round(p.estimate_minutes * 100.0 / (cap_week * weeks), 1) ELSE NULL END,
        'status', CASE WHEN cap_week * weeks <= 0 THEN 'none' WHEN p.estimate_minutes * 100.0 / (cap_week * weeks) <= 85 THEN 'ok'
                      WHEN p.estimate_minutes * 100.0 / (cap_week * weeks) <= 100 THEN 'tight' ELSE 'over' END)
        ORDER BY p.estimate_minutes DESC, u.display_name), '[]'::jsonb)
      FROM (
        SELECT person_id,
          count(*) FILTER (WHERE src = 'record')::int AS assigned_records,
          count(*) FILTER (WHERE src = 'task')::int AS assigned_tasks,
          coalesce(sum(est), 0)::int AS estimate_minutes,
          coalesce(sum(logged), 0)::int AS logged_minutes
        FROM (
          SELECT r.ball_in_court_user_id AS person_id, 'record' AS src, coalesce(e.estimate_minutes, 0) AS est, 0 AS logged
            FROM public.register_records r LEFT JOIN public.record_estimates e ON e.entity_id = r.entity_id
           WHERE r.is_current AND r.state IN ('entry', 'in_review', 'in_approval') AND r.ball_in_court_user_id IS NOT NULL
             AND (p_region IS NULL OR r.region_id = p_region) AND public.app_region_read(r.is_global, r.region_id)
          UNION ALL
          SELECT t.ball_in_court_user_id, 'task', 0, 0 FROM public.task_instances t
           WHERE t.state IN ('open', 'entry', 'in_review', 'in_approval') AND t.ball_in_court_user_id IS NOT NULL
             AND (p_region IS NULL OR t.region_id = p_region)
          UNION ALL
          SELECT e.person_id, 'log', 0, e.minutes FROM public.record_time_entries e
           JOIN public.register_records r ON r.entity_id = e.entity_id AND r.is_current
           WHERE e.day BETWEEN p_from AND p_to AND (p_region IS NULL OR r.region_id = p_region) AND public.app_region_read(r.is_global, r.region_id)
          UNION ALL
          SELECT e.person_id, 'log', 0, e.minutes FROM public.time_entries e
           WHERE e.day BETWEEN p_from AND p_to AND (p_region IS NULL OR e.region_id = p_region)
        ) w GROUP BY person_id
      ) p JOIN public.users u ON u.id = p.person_id));
END $$;

-- data reset (0152): record-tied rows are kept only when the record is kept (same temp table as document_record_snapshots).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''record_time_entries''' IN def) = 0 THEN
    IF position('  ) v(tbl, action, keep_where)' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the mixed list anchor was not found'; END IF;
    def := replace(def, '  ) v(tbl, action, keep_where)',
      E',\n    (''record_time_entries'', ''mixed'', ''entity_id IN (SELECT entity_id FROM pg_temp.reset_keep_entities)''),\n    (''record_estimates'', ''mixed'', ''entity_id IN (SELECT entity_id FROM pg_temp.reset_keep_entities)'')\n  ) v(tbl, action, keep_where)');
  END IF;
  EXECUTE def;
END $$;

ALTER TABLE public.record_estimates OWNER TO pmis_definer;
ALTER TABLE public.record_time_entries OWNER TO pmis_definer;
REVOKE ALL ON public.record_estimates, public.record_time_entries FROM PUBLIC;
GRANT SELECT ON public.record_estimates, public.record_time_entries TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.record_time_entries TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.record_estimates TO pmis_definer;
GRANT SELECT ON public.register_records, public.task_instances, public.users, public.settings TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION public.record_time_may_work(public.register_records) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_estimate_set(uuid, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_time_set(uuid, date, integer, text) OWNER TO pmis_definer;
  ALTER FUNCTION public.record_time_summary(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION public.workload_summary(date, date, integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.record_time_may_work(public.register_records), public.record_estimate_set(uuid, integer, text),
    public.record_time_set(uuid, date, integer, text), public.record_time_summary(uuid), public.workload_summary(date, date, integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION public.record_time_may_work(public.register_records), public.record_estimate_set(uuid, integer, text),
    public.record_time_set(uuid, date, integer, text), public.record_time_summary(uuid), public.workload_summary(date, date, integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.record_estimate_set(uuid, integer, text), public.record_time_set(uuid, date, integer, text),
      public.record_time_summary(uuid), public.workload_summary(date, date, integer) TO pmis_app;
  END IF;
END $$;
