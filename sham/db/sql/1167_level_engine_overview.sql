-- 1167_level_engine_overview (FR-7 phase 1): one read model of the approval levels of every kind of record. Mirror: db/sql/1167_level_engine_overview.sql
-- (kept identical to prisma/migrations/1167_level_engine_overview/migration.sql).
--
-- Phase 1 only. It reads the existing configuration (the fixed two levels, the Responsibility Matrix cells of the workflow stages and of the registers) and
-- answers it in one shape, so one Settings screen can show how every kind of record is approved. It stores nothing, changes no table, no function that
-- decides who may act (wf_task_levels, wf_cell, wf_rule, wf_eligible and the reg_* functions are not touched) and grants nothing. The gate is the one of
-- matrix_simulate: a System Admin or a delegate of the Responsibility Matrix.
-- Not in this phase (they change who may approve and wait for the owner's explicit go): one engine behind the task, register and snag paths, editing
-- the rule, claim, delegate and cover from this screen.

CREATE OR REPLACE FUNCTION level_engine_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE tasks jsonb; regs jsonb; wf uuid := public.active_workflow_id();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT (public.app_actor_is_admin('matrix', 'view') OR public.app_actor_is_admin('matrix', 'edit')) THEN
    RAISE EXCEPTION 'level overview: System Admin or a delegate of the Responsibility Matrix required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
    'kind', 'task', 'label_en', 'Workflow tasks', 'label_ar', 'مهام سير العمل',
    'rows', (SELECT count(*) FROM public.task_definitions t WHERE t.workflow_id = wf),
    'entry', jsonb_build_object(
      'any_one', (SELECT count(*) FROM public.matrix_cells c WHERE c.stage_id IS NOT NULL AND c.level = 1 AND c.retired_at IS NULL AND c.rule = 'any_one'),
      'all_members', (SELECT count(*) FROM public.matrix_cells c WHERE c.stage_id IS NOT NULL AND c.level = 1 AND c.retired_at IS NULL AND c.rule = 'all_members')),
    'approve', jsonb_build_object(
      'any_one', (SELECT count(*) FROM public.matrix_cells c WHERE c.stage_id IS NOT NULL AND c.level = 3 AND c.retired_at IS NULL AND c.rule = 'any_one'),
      'all_members', (SELECT count(*) FROM public.matrix_cells c WHERE c.stage_id IS NOT NULL AND c.level = 3 AND c.retired_at IS NULL AND c.rule = 'all_members'))
  ) INTO tasks;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'register_key', d.register_key, 'name_en', d.name_en, 'name_ar', d.name_ar, 'enabled', d.enabled,
    'entry', jsonb_build_object(
      'any_one', (SELECT count(*) FROM public.matrix_cells c WHERE c.register_key = d.register_key AND c.level = 1 AND c.retired_at IS NULL AND c.rule = 'any_one'),
      'all_members', (SELECT count(*) FROM public.matrix_cells c WHERE c.register_key = d.register_key AND c.level = 1 AND c.retired_at IS NULL AND c.rule = 'all_members')),
    'approve', jsonb_build_object(
      'any_one', (SELECT count(*) FROM public.matrix_cells c WHERE c.register_key = d.register_key AND c.level = 3 AND c.retired_at IS NULL AND c.rule = 'any_one'),
      'all_members', (SELECT count(*) FROM public.matrix_cells c WHERE c.register_key = d.register_key AND c.level = 3 AND c.retired_at IS NULL AND c.rule = 'all_members'))
  ) ORDER BY d.register_key), '[]'::jsonb) INTO regs FROM public.register_definitions d;
  RETURN jsonb_build_object(
    'fixed_levels', 2,
    'levels', jsonb_build_array(
      jsonb_build_object('level', 1, 'kind', 'entry', 'label_en', 'Data Entry', 'label_ar', 'إدخال البيانات'),
      jsonb_build_object('level', 2, 'kind', 'approve', 'label_en', 'Data Reviewer and Approver', 'label_ar', 'مراجع ومعتمد البيانات')),
    'tasks', tasks, 'registers', regs);
END $$;

DO $$
BEGIN
  ALTER FUNCTION level_engine_overview() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION level_engine_overview() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION level_engine_overview() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION level_engine_overview() TO pmis_app;
  END IF;
END $$;
