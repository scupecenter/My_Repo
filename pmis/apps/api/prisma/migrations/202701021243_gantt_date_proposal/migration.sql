-- 202701021243_gantt_date_proposal (contract 0.15.839): move the planned date of a milestone from the Gantt, through Change Control (N-057). Mirrored byte-identical in db/sql/202701021243_gantt_date_proposal.sql and the prisma migrations folder.
--
-- Additive. No new table, no new permission, no widening: the move is a Change Control proposal ('Baseline Re-plan'), entered by the caller as a draft through reg_save_record
-- like site_propose_change, and it is approved by the same levels as any other change. The date of the milestone's own task changes only when the final approval comes.
--   1. site_propose_date(site, stage code, new date, reason): one draft with field_item task.planned_date.<stage code> (old and new date as text). The task is the
--      active milestone task (is_milestone_task) of the stage, in the state that still has a planned date to move (not N/A, skipped or approved).
--   2. p4a_feed_change is patched in place (anchor checked): on the final approval of such a record the planned date is written (ao_task_write), the task and the site are
--      recalculated (ao_task_recalc) and the change is audited and marked applied. A withdrawal changes nothing.
-- Every new function is SECURITY DEFINER with search_path = pg_catalog, public, pg_temp, owned by sham_definer, PUBLIC revoked.

SELECT set_config('app.region_ids', '*', true);

-- The milestone task of a site at a stage code (internal): the active milestone task of the stage that still has a planned date to move.
CREATE OR REPLACE FUNCTION gd_milestone_task(p_site uuid, p_stage text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id FROM public.task_instances t
  JOIN public.task_definitions td ON td.id = t.task_def_id AND td.is_active AND td.is_milestone_task
  JOIN public.stage_definitions st ON st.id = td.stage_id AND st.code = p_stage
  WHERE t.site_id = p_site AND t.state NOT IN ('na', 'skipped', 'approved')
  ORDER BY td.sort_order, t.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION site_propose_date(p_site uuid, p_stage text, p_new date, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor(); s public.sites%ROWTYPE; regs int[]; tid uuid; old_d date; cid text; rid uuid; errs jsonb := '[]'::jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.sites WHERE id = p_site;
  regs := public.wf_actor_regions('sites', 'view');
  IF NOT FOUND OR (regs IS NOT NULL AND NOT (s.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site does not exist or is not visible to you.'));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN errs := errs || public.reg_err_item('/reason', 'required', 'A proposal needs a reason.'); END IF;
  IF p_new IS NULL OR p_new < DATE '2020-01-01' OR p_new > DATE '2035-12-31' THEN
    errs := errs || public.reg_err_item('/new_date', 'invalid_date', 'The date must be between 2020-01-01 and 2035-12-31.');
  END IF;
  tid := public.gd_milestone_task(p_site, coalesce(p_stage, ''));
  IF tid IS NULL THEN errs := errs || public.reg_err_item('/stage_code', 'unknown_milestone', 'The site has no milestone task with a planned date to move at this stage.');
  ELSE
    old_d := public.ao_task_date(tid, 'planned_date');
    IF old_d IS NOT DISTINCT FROM p_new THEN errs := errs || public.reg_err_item('/new_date', 'unchanged', 'The milestone has this planned date already.'); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  cid := 'GDC-' || s.site_code || '-' || upper(left(p_stage, 12)) || '-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);
  rid := public.reg_save_record('change_control', NULL, NULL, p_site, NULL,
    jsonb_build_object('change_id', cid, 'change_type', 'Baseline Re-plan', 'change_scope', 'Field', 'field_item', 'task.planned_date.' || p_stage,
                       'old_value', coalesce(old_d::text, '(none)'), 'new_value', p_new::text, 'reason', btrim(p_reason), 'request_date', current_date::text), NULL, NULL, false);
  PERFORM public.log_audit_write('milestone_date_proposed', 'site', p_site::text, jsonb_build_object('stage_code', p_stage, 'planned_date', old_d),
    jsonb_build_object('stage_code', p_stage, 'planned_date', p_new, 'record_id', rid), btrim(p_reason), p_site, s.region_id);
  RETURN jsonb_build_object('record_id', rid, 'change_id', cid, 'stage_code', p_stage, 'old_date', old_d, 'new_date', p_new);
END $$;

-- The approved feed applies the date (patched in place; the anchor is the end of the site-field block of 0062).
CREATE OR REPLACE FUNCTION gd_apply_date(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.register_records%ROWTYPE; stg text; tid uuid; nd date; od date;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  stg := substr(coalesce(r.data ->> 'field_item', ''), length('task.planned_date.') + 1);
  nd := public.p4a_date(r.data ->> 'new_value');
  tid := public.gd_milestone_task(r.site_id, stg);
  IF tid IS NULL OR nd IS NULL THEN RETURN jsonb_build_object('applied', false, 'detail', 'the milestone task is no longer open or the date is not valid'); END IF;
  od := public.ao_task_date(tid, 'planned_date');
  PERFORM public.ao_task_write(tid, 'planned_date', nd, (SELECT admin_override FROM public.task_instances WHERE id = tid));
  PERFORM public.ao_task_recalc(tid, 'planned_date');
  RETURN jsonb_build_object('applied', true, 'stage_code', stg, 'task_id', tid, 'old_date', od, 'new_date', nd);
END $$;

DO $$
DECLARE def text; anchor text := E'  -- Cancellation (rules.md 2.4)'; patch text; reg text := 'p4a_feed_change(uuid)';
BEGIN
  def := pg_get_functiondef(to_regprocedure('public.p4a_feed_change(uuid)'));
  IF position('gd_apply_date' IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'p4a_feed_change: the anchor (Cancellation block) is missing, patch not applied'; END IF;
  patch := E'  -- a milestone date moved from the Gantt applies to the task of the milestone (N-057)\n'
        || E'  IF NOT wd AND ct = ''Baseline Re-plan'' AND coalesce(d ->> ''field_item'', '''') LIKE ''task.planned_date.%'' AND r.site_id IS NOT NULL THEN\n'
        || E'    applied_ := public.gd_apply_date(r.id);\n'
        || E'    IF coalesce((applied_ ->> ''applied'')::boolean, false) THEN\n'
        || E'      UPDATE public.change_requests SET status = ''applied'', applied = applied_ WHERE id = r.entity_id;\n'
        || E'      PERFORM public.p4a_audit(''milestone_date_applied'', ''site'', r.site_id::text, jsonb_build_object(''planned_date'', applied_ -> ''old_date''), jsonb_build_object(''planned_date'', applied_ -> ''new_date''),\n'
        || E'        ''approved Change Control '' || code, r.site_id, r.region_id);\n'
        || E'    END IF;\n'
        || E'  END IF;\n';
  EXECUTE replace(def, anchor, patch || anchor);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['gd_milestone_task(uuid,text)', 'site_propose_date(uuid,text,date,text)', 'gd_apply_date(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_propose_date(uuid,text,date,text) TO sham_app;
  END IF;
END $$;
