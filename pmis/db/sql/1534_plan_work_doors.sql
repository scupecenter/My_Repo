-- 1534_plan_work_doors (PW-1): the doors of the Plan row to Work link, and its three Settings keys.
--   dp_work_types()                the list of work types (the stored list, else one per stage of the published workflow; internal)
--   dp_row_set_work_type(row,type) sets the work type of a row and ticks the tasks of that stage the row's site still has to do
--   dp_row_task_set(row,task,on)   ticks or unticks one task on a row (a task of any stage can be added)
--   dp_row_tasks_json(row)         the checklist of a row: each task, its state, whether it is ready, and whether it is ticked
-- dp_cfg() and admin_set_daily_plan_settings() are patched IN PLACE (anchor checks raise when the text moved) to carry
--   work_types (list of {code,label_en,label_ar}; empty = one per stage), select_all_default, carry_over, ready_check.
-- Grants: EXECUTE on the three doors to pmis_app (dp_work_types stays definer-only). Mirror: db/sql/1534_plan_work_doors.sql.

SELECT set_config('app.region_ids', '*', true);

-- the stage rows of the published workflow, as work types (one per stage of each stream)
CREATE OR REPLACE FUNCTION dp_work_types() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN jsonb_typeof(public.dp_cfg() -> 'work_types') = 'array' AND jsonb_array_length(public.dp_cfg() -> 'work_types') > 0
              THEN public.dp_cfg() -> 'work_types'
         ELSE (SELECT coalesce(jsonb_agg(jsonb_build_object('code', s.code, 'label_en', coalesce(s.stream_code || ' · ', '') || s.name_en,
                                                           'label_ar', coalesce(s.stream_code || ' · ', '') || coalesce(s.name_ar, s.name_en),
                                                           'stream', s.stream_code) ORDER BY s.stream_code NULLS LAST, s.seq), '[]'::jsonb)
               FROM public.stage_definitions s
               WHERE s.is_active AND s.workflow_id = (SELECT w.id FROM public.workflow_definitions w WHERE w.status = 'published'
                                                        ORDER BY w.effective_from DESC, w.version DESC LIMIT 1))
         END
$$;

-- the task instances a stage code names, at one site (the stage of the site's own workflow)
CREATE OR REPLACE FUNCTION dp_stage_tasks(p_site uuid, p_stage text) RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id FROM public.task_instances t
  JOIN public.task_definitions d ON d.id = t.task_def_id
  JOIN public.stage_definitions sd ON sd.id = d.stage_id
  WHERE t.site_id = p_site AND sd.code = p_stage AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')
$$;

-- the plan, the row and the rights of one row write (the same gate as dp_save_row: view right, entry holder, an unlocked day)
CREATE OR REPLACE FUNCTION dp_row_gate(p_row uuid) RETURNS public.daily_plan_rows
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.daily_plan_rows%ROWTYPE; p public.daily_plans%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'daily plan: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.daily_plan_rows WHERE id = p_row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The plan row does not exist or is not visible to you.')); END IF;
  SELECT * INTO p FROM public.daily_plans WHERE id = r.plan_id;
  p := public.dp_for_change(p.region_id, p.plan_date, NULL);
  PERFORM public.dp_require_entry(p.region_id);
  PERFORM public.ent_lock_check('daily_plan_row', r.id, '{}'::jsonb);
  RETURN r;
END $$;

-- one task of a row, with its readiness: ready = the task can be worked now (open, entry or returned); done = submitted with an actual date
CREATE OR REPLACE FUNCTION dp_row_tasks_json(p_row uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.daily_plan_rows%ROWTYPE; p public.daily_plans%ROWTYPE; out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'daily plan: no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO r FROM public.daily_plan_rows WHERE id = p_row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The plan row does not exist or is not visible to you.')); END IF;
  SELECT * INTO p FROM public.daily_plans WHERE id = r.plan_id;
  IF NOT public.app_region_check(p.region_id) OR NOT public.dp_right(public.app_actor(), p.region_id, 'view') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'You may not open the Daily Plan of this region.'));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'task_id', t.id, 'code', d.code, 'name_en', d.name_en, 'name_ar', d.name_ar, 'stage', sd.code, 'state', t.state,
      'planned_date', t.planned_date, 'actual_date', t.actual_date,
      'selected', x.id IS NOT NULL AND NOT x.removed, 'source', x.source, 'carried', x.carried_from IS NOT NULL,
      'ready', t.state IN ('open', 'entry', 'rejected'),
      'done', t.actual_date IS NOT NULL AND t.state IN ('in_review', 'in_approval', 'approved'))
    ORDER BY sd.seq, d.code), '[]'::jsonb) INTO out
  FROM public.task_instances t
  JOIN public.task_definitions d ON d.id = t.task_def_id
  JOIN public.stage_definitions sd ON sd.id = d.stage_id
  LEFT JOIN public.daily_plan_row_tasks x ON x.row_id = r.id AND x.task_instance_id = t.id
  WHERE t.site_id = r.site_id AND NOT t.is_na AND t.state NOT IN ('na', 'skipped')
    AND (x.id IS NOT NULL OR (r.work_type IS NOT NULL AND sd.code = r.work_type));
  RETURN jsonb_build_object('row_id', r.id, 'work_type', r.work_type, 'blockers', public.trip_blockers(r.site_id), 'tasks', out);
END $$;

-- set (or clear, with NULL) the work type of a row. The default ticks come from select_all_default (on by default): every task of the stage
-- that is still to do; earlier default ticks of another type are dropped, ticks the user added by hand stay.
CREATE OR REPLACE FUNCTION dp_row_set_work_type(p_row uuid, p_type text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.daily_plan_rows%ROWTYPE; all_on boolean := coalesce((public.dp_cfg() ->> 'select_all_default')::boolean, true); tid uuid; before text;
BEGIN
  r := public.dp_row_gate(p_row);
  IF p_type IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.dp_work_types()) w WHERE w ->> 'code' = p_type) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/work_type', 'invalid', 'Pick a work type of the list in Settings > My Work > Daily Plan.')));
  END IF;
  before := r.work_type;
  UPDATE public.daily_plan_rows SET work_type = p_type, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE id = r.id;
  DELETE FROM public.daily_plan_row_tasks WHERE row_id = r.id AND source = 'default' AND carried_from IS NULL;
  IF p_type IS NOT NULL THEN
    FOR tid IN SELECT x FROM public.dp_stage_tasks(r.site_id, p_type) x LOOP
      INSERT INTO public.daily_plan_row_tasks (row_id, region_id, task_instance_id, source, removed, created_by)
      SELECT r.id, r.region_id, tid, 'default', NOT all_on OR t.state IN ('approved', 'in_review', 'in_approval'), public.app_actor()
      FROM public.task_instances t WHERE t.id = tid
      ON CONFLICT (row_id, task_instance_id) DO NOTHING;
    END LOOP;
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, before, after, reason, actor_id)
  VALUES ('daily_plan.row_work_type', 'daily_plan_row', r.id::text, r.region_id, jsonb_build_object('work_type', before), jsonb_build_object('work_type', p_type),
          'The work type of the plan row was set.', public.app_actor());
  RETURN public.dp_row_tasks_json(r.id);
END $$;

-- tick or untick one task on a row; a task of the site that the stage does not list is added by hand (source added)
CREATE OR REPLACE FUNCTION dp_row_task_set(p_row uuid, p_task uuid, p_selected boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.daily_plan_rows%ROWTYPE;
BEGIN
  IF p_selected IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/selected', 'required', 'true or false.'))); END IF;
  r := public.dp_row_gate(p_row);
  IF NOT EXISTS (SELECT 1 FROM public.task_instances t WHERE t.id = p_task AND t.site_id = r.site_id AND NOT t.is_na) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not belong to the site of this row.'));
  END IF;
  INSERT INTO public.daily_plan_row_tasks (row_id, region_id, task_instance_id, source, removed, created_by)
  VALUES (r.id, r.region_id, p_task, 'added', NOT p_selected, public.app_actor())
  ON CONFLICT (row_id, task_instance_id) DO UPDATE SET removed = NOT p_selected;
  INSERT INTO public.audit_log (action, entity_type, entity_id, region_id, before, after, reason, actor_id)
  VALUES ('daily_plan.row_task', 'daily_plan_row', r.id::text, r.region_id, NULL, jsonb_build_object('task_id', p_task, 'selected', p_selected),
          'A task was ticked or unticked on the plan row.', public.app_actor());
  RETURN public.dp_row_tasks_json(r.id);
END $$;

-- Settings: dp_cfg and admin_set_daily_plan_settings patched in place (the 1077 pattern)
DO $$
DECLARE
  def text;
  c1 text := '''request_gate'', ''{"procurement": true, "access": true}''::jsonb,';
  k1 text := '''reminder_hour'', ''discipline_view'', ''request_gate'') THEN';
  v1 text := '  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', errs)); END IF;';
  n1 text := '''version'', (cur ->> ''version'')::integer + 1);';
  v_add text := $blk$  -- the plan to work link (1534): work type list, the default tick, the carry-over and the ready check (optional keys)
  IF p_body ? 'work_types' THEN
    IF jsonb_typeof(p_body -> 'work_types') IS DISTINCT FROM 'array' OR jsonb_array_length(p_body -> 'work_types') > 100
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_body -> 'work_types') w
                  WHERE jsonb_typeof(w) IS DISTINCT FROM 'object' OR btrim(coalesce(w ->> 'code', '')) = '' OR btrim(coalesce(w ->> 'label_en', '')) = ''
                     OR EXISTS (SELECT 1 FROM jsonb_object_keys(w) kk WHERE kk NOT IN ('code', 'label_en', 'label_ar', 'stream'))) THEN
      errs := errs || public.reg_err_item('/work_types', 'invalid', 'A list of {code, label_en, label_ar}; empty means one work type per stage.');
    END IF;
  END IF;
  IF p_body ? 'select_all_default' AND jsonb_typeof(p_body -> 'select_all_default') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/select_all_default', 'invalid', 'true or false.'); END IF;
  IF p_body ? 'carry_over' AND jsonb_typeof(p_body -> 'carry_over') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/carry_over', 'invalid', 'true or false.'); END IF;
  IF p_body ? 'ready_check' AND jsonb_typeof(p_body -> 'ready_check') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/ready_check', 'invalid', 'true or false.'); END IF;
$blk$;
  n_add text := '''work_types'', coalesce(p_body -> ''work_types'', cur -> ''work_types'', ''[]''::jsonb), ''select_all_default'', coalesce((p_body ->> ''select_all_default'')::boolean, (cur ->> ''select_all_default'')::boolean, true), ''carry_over'', coalesce((p_body ->> ''carry_over'')::boolean, (cur ->> ''carry_over'')::boolean, true), ''ready_check'', coalesce((p_body ->> ''ready_check'')::boolean, (cur ->> ''ready_check'')::boolean, true),';
BEGIN
  def := pg_get_functiondef('public.dp_cfg()'::regprocedure);
  IF position('select_all_default' IN def) = 0 THEN
    IF (length(def) - length(replace(def, c1, ''))) / length(c1) <> 1 THEN RAISE EXCEPTION 'dp_cfg(): the request_gate default is not where it was'; END IF;
    EXECUTE replace(def, c1, c1 || ' ''work_types'', ''[]''::jsonb, ''select_all_default'', true, ''carry_over'', true, ''ready_check'', true,');
  END IF;

  def := pg_get_functiondef('public.admin_set_daily_plan_settings(jsonb, text, integer)'::regprocedure);
  IF position('select_all_default' IN def) = 0 THEN
    IF (length(def) - length(replace(def, k1, ''))) / length(k1) <> 1 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the key list is not where it was'; END IF;
    IF (length(def) - length(replace(def, v1, ''))) / length(v1) <> 1 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the validation tail is not where it was'; END IF;
    IF (length(def) - length(replace(def, n1, ''))) / length(n1) <> 1 THEN RAISE EXCEPTION 'admin_set_daily_plan_settings(): the stored value is not where it was'; END IF;
    EXECUTE replace(replace(replace(def, k1, '''reminder_hour'', ''discipline_view'', ''request_gate'', ''work_types'', ''select_all_default'', ''carry_over'', ''ready_check'') THEN'), v1, v_add || v1), n1, n_add || ' ' || n1);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['dp_work_types()', 'dp_stage_tasks(uuid, text)', 'dp_row_gate(uuid)', 'dp_row_tasks_json(uuid)', 'dp_row_set_work_type(uuid, text)', 'dp_row_task_set(uuid, uuid, boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    -- BEGIN GRANT (PW-1): the three doors of the plan row to work link
    EXECUTE 'GRANT EXECUTE ON FUNCTION dp_row_set_work_type(uuid, text) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION dp_row_task_set(uuid, uuid, boolean) TO pmis_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION dp_row_tasks_json(uuid) TO pmis_app';
    -- END GRANT
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('plan_work_doors_applied', 'workflow', NULL,
        jsonb_build_object('daily_plan.settings', 'work_types, select_all_default, carry_over, ready_check'),
        'The Plan row to Work link doors and settings were added (migration 1534).');
