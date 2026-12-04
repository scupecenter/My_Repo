-- 2932_d6_default_start (WF-03): starting D6 without a date defaults the actual start to the TE MOS date.
-- Mirror: db/sql/2932_d6_default_start.sql (kept identical to prisma/migrations/2932_d6_default_start/migration.sql).
-- Number: the number of the pull request that carries it.
--
-- Spec (stories-workflow WF-03): the default start date is today, or the TE MOS date for D6. The contract text already said so; wf_start only used today.
-- The TE MOS date is read as the actual date of the D5 task (TE MOS) of the same site, the task D6 follows and the source of the register column TE MOS Actual (CJ).
-- Without such a date (none yet, N/A, or one outside the allowed range) the default stays today; every other task is unchanged; a start date sent by the caller always wins.
-- Only the default of the date changes: the checks, rights, audit and the result of wf_start are those of migration 0080. No role, permission key, grant or RLS change.
CREATE OR REPLACE FUNCTION wf_start(p_task uuid, p_version int, p_start date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; before jsonb; sid uuid; d date; pin uuid; cnt int; te_mos date;
BEGIN
  t := public.wf_lock_task(p_task, p_version);
  -- WF-03: the default start is today; for D6 it is the TE MOS date, the actual date of the D5 (TE MOS) task of the same site, when it has one that is not in the future
  IF p_start IS NULL AND EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.id = t.task_def_id AND td.code = 'D6') THEN
    SELECT ti.actual_date INTO te_mos FROM public.task_instances ti JOIN public.task_definitions td ON td.id = ti.task_def_id
      WHERE ti.site_id = t.site_id AND td.code = 'D5' AND NOT ti.is_na AND ti.actual_date IS NOT NULL ORDER BY ti.actual_date DESC LIMIT 1;
    IF te_mos IS NOT NULL AND (te_mos > public.cal_today() OR te_mos < DATE '2020-01-01') THEN te_mos := NULL; END IF;
  END IF;
  d := coalesce(p_start, te_mos, public.cal_today());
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
END $$;
