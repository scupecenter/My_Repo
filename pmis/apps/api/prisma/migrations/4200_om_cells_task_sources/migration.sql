-- O&M permit matrix cells and register task sources (records review 2026-12-05, gaps G-C2 and G-C7; docs/plans/2026-12-05-om-cells-task-sources.md).
-- G-C2: permits_hse_om had no matrix cells (deferred in 053: "O&M has none until the admin names them (B10)"), so every O&M permit approval
--       fell through B10 to System Admins. Seeds the default (global) L1/L3 cells with NO holder, the same shape as 4148 (G-C1): the owner
--       names the holders in Settings (Responsibility Matrix). No assignee, no role, no grant or permission change.
-- G-C7: warehouse and warranty_dlp have matching workflow tasks (E3, B14; 012_reference_seed.sql) but no
--       register_task_sources row, so the register's approval could never close the task (reg_link_task()/reg_complete_task() match on
--       register_task_sources, 018:823-848). Adds the two links, inactive; once the owner switches one on, approval closes the task and stamps it from the named date field.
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

-- G-C7: link warehouse E3 and warranty_dlp B14 to their workflow tasks, seeded INACTIVE (nothing fires until the owner turns a row on in
-- Settings > Registers > Task source rules). as_built D15 and dismantle E1 are carried by 4275 (#3160); dismantle E2 is not mapped (it spans the CW and TE parts).
-- Each row is added only when its register exists (FK to register_definitions), the field is a date field of it and the task is defined.
INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order, is_active)
SELECT v.register_key, v.task_code, v.date_field, '{}'::jsonb, '{}'::jsonb, v.sort_order, false
FROM (VALUES
  ('warehouse',    'E3',  'doc_date',   10),
  ('warranty_dlp', 'B14', 'start_date', 10)
) AS v(register_key, task_code, date_field, sort_order)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = v.register_key AND f.code = v.date_field AND f.field_type = 'date')
  AND EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = v.task_code)
ON CONFLICT (register_key, task_code) DO NOTHING;

SELECT tpl_sync_all();
