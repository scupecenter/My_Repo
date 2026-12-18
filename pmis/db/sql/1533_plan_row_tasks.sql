-- 1533_plan_row_tasks (PW-1): a Daily Plan row names a work type and the task instances it covers.
-- Adds the table daily_plan_row_tasks (the tasks ticked on a row) and the column daily_plan_rows.work_type (a stage code).
-- The table is region-scoped by RLS like daily_plan_rows, has no rights for pmis_app, and is reached only through the doors of 1534.
-- data_reset_plan() is patched IN PLACE (one new project-data line). Nothing is deleted or rewritten; old rows keep work_type NULL.
-- Mirror: db/sql/1533_plan_row_tasks.sql (kept byte-identical to apps/api/prisma/migrations/1533_plan_row_tasks/migration.sql).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS work_type text;

CREATE TABLE IF NOT EXISTS daily_plan_row_tasks (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  row_id           uuid NOT NULL REFERENCES daily_plan_rows (id) ON DELETE CASCADE,
  region_id        integer NOT NULL,
  task_instance_id uuid NOT NULL REFERENCES task_instances (id) ON DELETE CASCADE,
  source           text NOT NULL DEFAULT 'default' CHECK (source IN ('default', 'added')),
  removed          boolean NOT NULL DEFAULT false,
  carried_from     uuid REFERENCES daily_plan_rows (id) ON DELETE SET NULL,
  created_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (row_id, task_instance_id)
);
CREATE INDEX IF NOT EXISTS daily_plan_row_tasks_task_idx ON daily_plan_row_tasks (task_instance_id);

ALTER TABLE daily_plan_row_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE daily_plan_row_tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_plan_row_tasks_region ON daily_plan_row_tasks;
CREATE POLICY daily_plan_row_tasks_region ON daily_plan_row_tasks FOR ALL
  USING (public.app_region_check(region_id)) WITH CHECK (public.app_region_check(region_id));

ALTER TABLE daily_plan_row_tasks OWNER TO pmis_definer;
REVOKE ALL ON daily_plan_row_tasks FROM PUBLIC;
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON public.daily_plan_row_tasks FROM %s', CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.daily_plan_row_tasks TO pmis_reset_owner'; END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON daily_plan_row_tasks TO pmis_definer;
GRANT SELECT ON task_definitions, stage_definitions, workflow_definitions TO pmis_definer;

-- data reset: the table is project data of the daily_plan part, patched in place
DO $$
DECLARE def text; a text := '(''daily_plan_rows'', ''delete'', ''daily_plan'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('daily_plan_row_tasks' IN def) = 0 THEN
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'data_reset_plan(): the daily_plan_rows line is not where it was'; END IF;
    EXECUTE replace(def, a, '(''daily_plan_row_tasks'', ''delete'', ''daily_plan'', ''ARRAY[''''daily_plan'''']''), ' || a);
  END IF;
END $$;

-- data reset: the table goes away with its daily-plan row (ON DELETE CASCADE), so it belongs to the cascaded list of data_reset_core (0152 checks every classified table has a place there)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''daily_plan_row_tasks''' IN def) = 0 THEN
    IF position($q$'site_snapshots', 'import_batch_rows'];$q$ IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded tail was not found'; END IF;
    EXECUTE replace(def, $q$'site_snapshots', 'import_batch_rows'];$q$, $q$'site_snapshots', 'import_batch_rows', 'daily_plan_row_tasks'];$q$);
  END IF;
END $$;


INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('plan_row_tasks_applied', 'workflow', NULL,
        jsonb_build_object('tables', 'daily_plan_row_tasks', 'columns', 'daily_plan_rows.work_type'),
        'The Daily Plan row can name a work type and the tasks it covers (migration 1533).');
