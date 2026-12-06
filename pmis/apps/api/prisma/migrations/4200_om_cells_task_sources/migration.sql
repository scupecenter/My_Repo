-- O&M permit matrix cells (records review 2026-12-05, gap G-C2; the task source rows of G-C7 were taken out, see the plan; docs/plans/2026-12-05-om-cells-task-sources.md).
-- G-C2: permits_hse_om had no matrix cells (deferred in 053: "O&M has none until the admin names them (B10)"), so every O&M permit approval
--       fell through B10 to System Admins. Seeds the default (global) L1/L3 cells with NO holder, the same shape as 4148 (G-C1): the owner
--       names the holders in Settings (Responsibility Matrix). No assignee, no role, no grant or permission change.
-- G-C7 (task sources for warehouse E3 and warranty_dlp B14) is not here: both are open questions for the owner (docs/plans/specs/auto-4-task-source-rules.md).
-- Mirror: apps/api/prisma/migrations/4200_om_cells_task_sources/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- G-C2: default L1/L3 cells for permits_hse_om, no holder.
DO $$
DECLARE n int := 0;
BEGIN
  INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
  SELECT v.row_key, v.lvl, 'any_one', NULL, true, now()
    FROM (VALUES ('permits_hse_om', 1), ('permits_hse_om', 3)) AS v(row_key, lvl)
   WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.row_key AND d.is_active AND d.enabled)
     AND NOT EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = v.row_key AND c.level = v.lvl AND c.region_id IS NULL AND c.task_def_id IS NULL AND c.retired_at IS NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('om_matrix_cells_seeded', 'workflow', NULL, jsonb_build_object('cells_seeded', n), 'G-C2: default L1/L3 cells for permits_hse_om; holders are named in Settings.');
  END IF;
END $$;

