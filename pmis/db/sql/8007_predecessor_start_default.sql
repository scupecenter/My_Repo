-- 8007_predecessor_start_default: CP-05 (joint review 2026-12-05). E-21 verdicts the D6 <- D5 start-date default for one task
-- pair; the mechanism is general. task_predecessors already links every task to its predecessors and the lock code resolves
-- them for all tasks (task-view.service.ts lockReasons), but wf_start defaulted every start to today: no task inherited its
-- predecessor's actual date, so the date was typed by hand on every start.
-- Now: when a task starts WITHOUT an explicit date, the start defaults to the latest actual date of its approved (or na /
-- skipped) predecessors on the same site, and falls back to today when no predecessor has an actual date yet. An explicit date
-- is unchanged (p_start always wins; the same future/2020 validation applies).
-- Mirror: db/sql/8007_predecessor_start_default.sql (kept byte-identical).
-- Additive: one new read function and wf_start redefined with the new default. No table, grant or permission change; the web
-- prefills the same value from the new suggested_start of the task view.

-- The default start of a task: the latest actual date of its approved predecessors on the same site (the same predecessor
-- resolution the lock reasons use), else NULL. Actual date = actual_date, else actual_start.
CREATE OR REPLACE FUNCTION public.wf_predecessor_start(p_task uuid) RETURNS date
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT max(coalesce(pi.actual_date, pi.actual_start))
  FROM public.task_instances t
  JOIN public.task_predecessors tp ON tp.task_def_id = t.task_def_id
  JOIN public.task_instances pi ON pi.site_id = t.site_id AND pi.task_def_id = tp.predecessor_id
  WHERE t.id = p_task AND pi.state IN ('approved', 'na', 'skipped')
$$;
ALTER FUNCTION public.wf_predecessor_start(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.wf_predecessor_start(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wf_predecessor_start(uuid) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.wf_predecessor_start(uuid) TO pmis_app;

-- wf_start (0085 definition kept; the ONLY change is the default of d, marked 4131)
CREATE OR REPLACE FUNCTION public.wf_start(p_task uuid, p_version integer, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; before jsonb; sid uuid; d date := coalesce(p_start, public.wf_predecessor_start(p_task), public.cal_today()); pin uuid; cnt int;
BEGIN
  t := public.wf_lock_task(p_task, p_version);
  -- 0085: on a site whose workflow locks are off, a locked task is entered as if it were open (kept for its approval)
  IF t.state = 'locked' AND public.swl_open_task(p_task, true) THEN t.state := 'open'; END IF;
  IF t.state <> 'open' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a pending task can be started (it is ' || t.state::text || ').'));
  END IF;
  IF d > public.cal_today() OR d < DATE '2020-01-01' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/actual_start', 'code', 'invalid_date', 'message', 'The start date cannot be in the future.'))));
  END IF;
  PERFORM public.wf_require_grant(t.region_id, 'edit');
  PERFORM public.wf_require_actor(p_task, 'entry', actor);
  before := public.wf_snap(p_task);
  SELECT count(*) INTO cnt FROM public.wf_eligible(p_task, 'entry');
  pin := CASE WHEN cnt > 1 THEN actor ELSE t.ball_in_court_user_id END;
  UPDATE public.task_instances SET state = 'entry', current_level = 1, actual_start = d, ball_in_court_user_id = pin, version = version + 1, updated_at = now() WHERE id = p_task;
  sid := public.wf_step(p_task, 1, 'start', actor, NULL, t.state, 'entry', false, false);
  PERFORM public.wf_audit('task_start', p_task, before, public.wf_snap(p_task), NULL);
  RETURN jsonb_build_object('step_ids', jsonb_build_array(sid), 'skipped_levels', '[]'::jsonb, 'unlocked_task_ids', '[]'::jsonb);
END $function$;
ALTER FUNCTION public.wf_start(uuid, integer, date) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.wf_start(uuid, integer, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.wf_start(uuid, integer, date) TO pmis_definer;
GRANT EXECUTE ON FUNCTION public.wf_start(uuid, integer, date) TO pmis_app;
