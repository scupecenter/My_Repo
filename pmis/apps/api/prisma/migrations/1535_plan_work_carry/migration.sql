-- 1535_plan_work_carry (PW-1): the ticked tasks count in the plan row, and what is not done carries to the next working day.
--   dp_row_json (patched IN PLACE): a row that has ticked tasks builds its planned and actual items and counts from them
--     (planned = the ticked tasks; actual = the ticked tasks submitted with an actual date). A row with no ticked task keeps the old rule.
--     A typed planned_work / actual_work override still wins, as before. The row also returns work_type and tasks_managed.
--   dp_carry_forward(date): copies the unfinished ticked tasks of the previous working day into the plan of that date (same site, same
--     work type); idempotent, never overwrites a row's own ticks. dp_tick calls it (patched IN PLACE), so no new job and no new grant.
-- Mirror: db/sql/1535_plan_work_carry.sql.

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION dp_carry_forward(p_date date) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prev date; src record; np public.daily_plans%ROWTYPE; nr public.daily_plan_rows%ROWTYPE; n integer := 0; k integer;
BEGIN
  IF NOT coalesce((public.dp_cfg() ->> 'carry_over')::boolean, true) OR NOT public.cal_is_workday(p_date) THEN RETURN 0; END IF;
  prev := public.cal_add_workdays(p_date, -1);
  FOR src IN
    SELECT r.id AS row_id, r.region_id, r.site_id, r.work_type, pl.region_id AS preg
    FROM public.daily_plans pl JOIN public.daily_plan_rows r ON r.plan_id = pl.id
    WHERE pl.plan_date = prev AND NOT r.removed AND r.work_type IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.daily_plan_row_tasks x JOIN public.task_instances t ON t.id = x.task_instance_id
                  WHERE x.row_id = r.id AND NOT x.removed AND NOT (t.actual_date IS NOT NULL AND t.state IN ('in_review', 'in_approval', 'approved'))
                    AND t.state NOT IN ('approved', 'na', 'skipped') AND NOT t.is_na)
  LOOP
    INSERT INTO public.daily_plans (region_id, plan_date) VALUES (src.preg, p_date) ON CONFLICT (region_id, plan_date) DO NOTHING;
    SELECT * INTO np FROM public.daily_plans WHERE region_id = src.preg AND plan_date = p_date;
    IF np.locked_at IS NOT NULL THEN CONTINUE; END IF;
    SELECT * INTO nr FROM public.daily_plan_rows WHERE plan_id = np.id AND site_id = src.site_id;
    IF NOT FOUND THEN
      INSERT INTO public.daily_plan_rows (plan_id, region_id, site_id, origin, work_type, updated_at)
      VALUES (np.id, src.region_id, src.site_id, 'added', src.work_type, clock_timestamp()) RETURNING * INTO nr;
    ELSIF nr.removed THEN
      CONTINUE;
    END IF;
    INSERT INTO public.daily_plan_row_tasks (row_id, region_id, task_instance_id, source, removed, carried_from)
    SELECT nr.id, src.region_id, x.task_instance_id, 'default', false, src.row_id
    FROM public.daily_plan_row_tasks x JOIN public.task_instances t ON t.id = x.task_instance_id
    WHERE x.row_id = src.row_id AND NOT x.removed AND NOT (t.actual_date IS NOT NULL AND t.state IN ('in_review', 'in_approval', 'approved'))
      AND t.state NOT IN ('approved', 'na', 'skipped') AND NOT t.is_na
    ON CONFLICT (row_id, task_instance_id) DO NOTHING;
    GET DIAGNOSTICS k = ROW_COUNT;
    IF k > 0 THEN
      IF nr.work_type IS NULL THEN UPDATE public.daily_plan_rows SET work_type = src.work_type WHERE id = nr.id; END IF;
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
DECLARE
  def text;
  d1 text := 'pc integer; ac integer; below boolean;';
  b1 text := '  below := p_date <= public.cal_today() AND ac < pc;';
  p1 text := '''planned_items'', auto -> ''planned_items'', ''actual_items'', auto -> ''actual_items'',';
  blk text := $blk$  -- the ticked tasks of the row (1535): planned = ticked, actual = ticked and submitted with an actual date
  IF p_row.id IS NOT NULL AND EXISTS (SELECT 1 FROM public.daily_plan_row_tasks x WHERE x.row_id = p_row.id AND NOT x.removed) THEN
    SELECT jsonb_agg(jsonb_build_object('kind', 'task', 'code', d.code, 'label', d.code || ' ' || d.name_en, 'task_id', t.id) ORDER BY d.code),
           coalesce(jsonb_agg(jsonb_build_object('kind', 'task', 'code', d.code, 'label', d.code || ' ' || d.name_en, 'task_id', t.id) ORDER BY d.code)
                    FILTER (WHERE t.actual_date IS NOT NULL AND t.state IN ('in_review', 'in_approval', 'approved')), '[]'::jsonb)
    INTO rt_planned, rt_actual
    FROM public.daily_plan_row_tasks x JOIN public.task_instances t ON t.id = x.task_instance_id JOIN public.task_definitions d ON d.id = t.task_def_id
    WHERE x.row_id = p_row.id AND NOT x.removed;
    IF NOT ov ? 'planned_work' THEN
      pc := jsonb_array_length(rt_planned);
      vals := vals || jsonb_build_object('planned_work', (SELECT string_agg(e ->> 'label', E'\n') FROM jsonb_array_elements(rt_planned) e));
    END IF;
    IF NOT ov ? 'actual_work' THEN
      ac := jsonb_array_length(rt_actual);
      vals := vals || jsonb_build_object('actual_work', nullif((SELECT string_agg(e ->> 'label', E'\n') FROM jsonb_array_elements(rt_actual) e), ''));
    END IF;
  END IF;
$blk$;
BEGIN
  def := pg_get_functiondef('public.dp_row_json(integer,date,uuid,public.daily_plan_rows)'::regprocedure);
  IF position('rt_planned' IN def) = 0 THEN
    IF (length(def) - length(replace(def, d1, ''))) / length(d1) <> 1 THEN RAISE EXCEPTION 'dp_row_json(): the declaration is not where it was'; END IF;
    IF (length(def) - length(replace(def, b1, ''))) / length(b1) <> 1 THEN RAISE EXCEPTION 'dp_row_json(): the below-target line is not where it was'; END IF;
    IF (length(def) - length(replace(def, p1, ''))) / length(p1) <> 1 THEN RAISE EXCEPTION 'dp_row_json(): the items line is not where it was'; END IF;
    EXECUTE replace(replace(replace(def, d1, d1 || ' rt_planned jsonb; rt_actual jsonb;'), b1, blk || b1),
                    p1, '''work_type'', p_row.work_type, ''tasks_managed'', rt_planned IS NOT NULL, ''planned_items'', coalesce(rt_planned, auto -> ''planned_items''), ''actual_items'', CASE WHEN rt_planned IS NOT NULL THEN rt_actual ELSE auto -> ''actual_items'' END,');
  END IF;

  -- dp_tick: the carry-over runs with the tick (idempotent), the last RETURN gains the count
  def := pg_get_functiondef('public.dp_tick()'::regprocedure);
  IF position('dp_carry_forward' IN def) = 0 THEN
    IF (length(def) - length(replace(def, E'  RETURN n;\nEND', ''))) / length(E'  RETURN n;\nEND') <> 1 THEN RAISE EXCEPTION 'dp_tick(): the closing RETURN is not where it was'; END IF;
    EXECUTE replace(def, E'  RETURN n;\nEND', E'  RETURN n + public.dp_carry_forward(public.cal_today());\nEND');
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION dp_carry_forward(date) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION dp_carry_forward(date) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION dp_carry_forward(date) TO pmis_definer;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('plan_work_carry_applied', 'workflow', NULL,
        jsonb_build_object('functions', 'dp_row_json (ticked tasks count), dp_carry_forward, dp_tick'),
        'Ticked tasks count in the plan row and unfinished ones carry to the next working day (migration 1535).');
