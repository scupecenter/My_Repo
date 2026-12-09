-- 4826_snags_matrix_cells (contract 0.15.4826, U-17 rest, step 3): the Matrix cells of the register 'snags', copied from the existing 'quality' cells. Mirror: apps/api/prisma/migrations/4826_snags_matrix_cells/migration.sql (kept identical).
--
-- Additive and inert: the register 'snags' is still switched off (4821), so no record can use these cells. Each global cell of the register row 'quality' (same level, same rule,
-- no region, no task definition, no stage) gets one cell of the row 'snags' with exactly the same assignees (users, roles, groups). The people who may act on snags are therefore
-- the people who already hold the quality rights: no new permission key, no role, no access widening. Idempotent (a cell that exists is kept, an assignee that exists is kept).
-- snag_cells_parity() lists every quality cell without its snags twin, a rule that differs, or an assignee that differs (empty = in step); it is the check before the data copy.
-- Cells with a region are not copied: they are the admin's own per-region choices and are decided in the Matrix screen once the register is switched on.
DO $$
DECLARE c record; nid uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = 'snags') THEN RETURN; END IF;
  FOR c IN SELECT x.id, x.level, x.rule FROM public.matrix_cells x
            WHERE x.register_key = 'quality' AND x.region_id IS NULL AND x.task_def_id IS NULL AND x.stage_id IS NULL ORDER BY x.level, x.id LOOP
    SELECT y.id INTO nid FROM public.matrix_cells y WHERE y.register_key = 'snags' AND y.level = c.level AND y.region_id IS NULL AND y.task_def_id IS NULL AND y.stage_id IS NULL ORDER BY y.id LIMIT 1;
    IF nid IS NULL THEN
      INSERT INTO public.matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('snags', c.level, c.rule, NULL, true, now()) RETURNING id INTO nid;
    END IF;
    INSERT INTO public.matrix_cell_assignees (cell_id, kind, ref_id)
      SELECT nid, a.kind, a.ref_id FROM public.matrix_cell_assignees a WHERE a.cell_id = c.id
      ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION snag_cells_parity() RETURNS TABLE (level integer, problem text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH q AS (SELECT x.id, x.level, x.rule FROM public.matrix_cells x WHERE x.register_key = 'quality' AND x.region_id IS NULL AND x.task_def_id IS NULL AND x.stage_id IS NULL),
       s AS (SELECT y.id, y.level, y.rule FROM public.matrix_cells y WHERE y.register_key = 'snags' AND y.region_id IS NULL AND y.task_def_id IS NULL AND y.stage_id IS NULL)
  SELECT q.level, 'no snags cell'::text FROM q WHERE public.app_actor() IS NOT NULL AND NOT EXISTS (SELECT 1 FROM s WHERE s.level = q.level)
  UNION ALL
  SELECT q.level, 'rule differs' FROM q JOIN s ON s.level = q.level WHERE public.app_actor() IS NOT NULL AND s.rule IS DISTINCT FROM q.rule
  UNION ALL
  SELECT q.level, 'assignees differ' FROM q JOIN s ON s.level = q.level
   WHERE public.app_actor() IS NOT NULL AND (
     EXISTS (SELECT 1 FROM public.matrix_cell_assignees a WHERE a.cell_id = q.id AND NOT EXISTS (SELECT 1 FROM public.matrix_cell_assignees b WHERE b.cell_id = s.id AND b.kind = a.kind AND b.ref_id = a.ref_id))
     OR EXISTS (SELECT 1 FROM public.matrix_cell_assignees b WHERE b.cell_id = s.id AND NOT EXISTS (SELECT 1 FROM public.matrix_cell_assignees a WHERE a.cell_id = q.id AND a.kind = b.kind AND a.ref_id = b.ref_id)));
$$;
DO $$
BEGIN
  ALTER FUNCTION snag_cells_parity() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION snag_cells_parity() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION snag_cells_parity() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION snag_cells_parity() TO pmis_app;
  END IF;
END $$;
