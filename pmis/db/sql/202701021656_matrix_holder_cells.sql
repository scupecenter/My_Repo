-- Matrix cells for the eight registers without any (records review 2026-12-05, gap G-C1; docs/plans/2026-12-05-matrix-holder-cells.md).
-- incidents, lessons_learned, invoices, tools_equipment, contract_boq, warranty_dlp, car_dispatcher, financial_advances had no matrix_cells
-- row for the register row, so every approval fell through B10 to System Admins. This seeds the default (global) L1/L3 cells with NO
-- holder: the owner names the holders in Settings (Responsibility Matrix); coverage reports them as empty until then. No assignee, no role,
-- no grant or permission change. Mirror: apps/api/prisma/migrations/202701021656_matrix_holder_cells/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE n int := 0;
BEGIN
  INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
  SELECT v.row_key, v.lvl, 'any_one', NULL, true, now()
    FROM (VALUES
      ('incidents', 1), ('incidents', 3),
      ('lessons_learned', 1), ('lessons_learned', 3),
      ('invoices', 1), ('invoices', 3),
      ('tools_equipment', 1), ('tools_equipment', 3),
      ('contract_boq', 1), ('contract_boq', 3),
      ('warranty_dlp', 1), ('warranty_dlp', 3),
      ('car_dispatcher', 1), ('car_dispatcher', 3),
      ('financial_advances', 1), ('financial_advances', 3)
    ) AS v(row_key, lvl)
   WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.row_key AND d.is_active AND d.enabled)
     AND NOT EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = v.row_key AND c.level = v.lvl AND c.region_id IS NULL AND c.task_def_id IS NULL AND c.retired_at IS NULL);
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('matrix_holder_cells_seeded', 'workflow', NULL, jsonb_build_object('cells_seeded', n), 'G-C1: default L1/L3 cells for the 8 registers without any; holders are named in Settings.');
  END IF;
END $$;

SELECT tpl_sync_all();
