-- 4281: the role and group a task or a workflow step waits on become real references, and role_in_use() counts them (links and relations gap 24).
-- Mirror: db/sql/4281_task_holder_refs.sql (kept identical to prisma/migrations/4281_task_holder_refs/migration.sql).
--
--   task_instances.ball_in_court_role_id, task_instances.ball_in_court_group_id and workflow_steps.holder_group_id are plain UUID columns since 0001_init.
--   Same method as 0182 (181_fk_id_columns.sql): the constraint is added NOT VALID, then VALIDATEd when the column holds no orphan; with orphans it stays
--   NOT VALID (every new or changed row is checked, old rows are not touched), a NOTICE names the count, and fk_orphan_report() lists it later
--   (the constraint names end in _idfk). No row is edited or deleted. ON DELETE RESTRICT for the role (roles are deactivated, never deleted; roles_guard uses role_in_use). ON DELETE SET NULL for the two group columns: the data reset (151, part roles) deletes groups, and a reset that keeps the sites must not fail on a task that waits on a deleted group.
--   role_in_use() also counts tasks that wait on the role. CREATE OR REPLACE keeps owner and grants. It is the 4280 definition plus one clause.
--   No table, no permission, no policy, no setting.

CREATE OR REPLACE FUNCTION role_in_use(p_role uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_role_assignments WHERE role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.matrix_cell_assignees WHERE kind = 'role' AND ref_id = p_role)
      OR EXISTS (SELECT 1 FROM public.delegations WHERE target_role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.announcement_targets WHERE kind = 'role' AND target_id = p_role)
      OR EXISTS (SELECT 1 FROM public.task_instances WHERE ball_in_court_role_id = p_role)
$$;

DO $$
DECLARE
  d record; n bigint;
BEGIN
  FOR d IN SELECT * FROM (VALUES
    ('task_instances', 'ball_in_court_role_id',  'roles',  'id', 'RESTRICT'),
    ('task_instances', 'ball_in_court_group_id', 'groups', 'id', 'SET NULL'),
    ('workflow_steps', 'holder_group_id',        'groups', 'id', 'SET NULL')
  ) AS v(child, col, parent, pcol, on_delete) LOOP
    CONTINUE WHEN to_regclass('public.' || d.child) IS NULL OR to_regclass('public.' || d.parent) IS NULL;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = d.child AND column_name = d.col);
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
                          WHERE k.contype = 'f' AND k.conrelid = ('public.' || d.child)::regclass AND k.confrelid = ('public.' || d.parent)::regclass AND a.attname = d.col AND cardinality(k.conkey) = 1);
    EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.%I = ch.%I)', d.child, d.col, d.parent, d.pcol, d.col) INTO n;
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I (%I) ON DELETE ' || d.on_delete || ' NOT VALID', d.child, d.child || '_' || d.col || '_idfk', d.col, d.parent, d.pcol);
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', d.child, d.child || '_' || d.col || '_idfk');
    ELSE
      RAISE NOTICE 'fk %.%: % orphan row(s), constraint left NOT VALID (new rows are checked); see fk_orphan_report()', d.child, d.col, n;
    END IF;
  END LOOP;
END $$;
