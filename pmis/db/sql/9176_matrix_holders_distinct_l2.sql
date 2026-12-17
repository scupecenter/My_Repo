-- 9176 (P-L31, PR #3455): separation of duties in the default Matrix holders of 4159. car_dispatcher and financial_advances were seeded with the
-- same role at both steps (FLEET_DISPATCHER / FIN_OFFICER), so one person could enter and approve. Level 3 (the approve step) becomes
-- car_dispatcher = CW_TL and financial_advances = PM (owner decision 2026-12-08; Q512: a custodian never approves their own expenses).
-- Seed fix only: a cell is changed only while its sole holder is still the 4159 default and the admin never edited it (no matrix_cell_update
-- audit row for it). A second run changes nothing. No role, grant or permission change; the engine's self-skip rule (B5) is untouched.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE r record; cid uuid; old_id uuid; new_id uuid; n int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('car_dispatcher', 'FLEET_DISPATCHER', 'CW_TL'),
    ('financial_advances', 'FIN_OFFICER', 'PM')
  ) AS v(code, old_role, new_role) LOOP
    SELECT id INTO old_id FROM roles WHERE code = r.old_role;
    SELECT id INTO new_id FROM roles WHERE code = r.new_role AND can_hold_matrix_levels;
    CONTINUE WHEN old_id IS NULL OR new_id IS NULL;
    SELECT c.id INTO cid FROM matrix_cells c WHERE c.register_key = r.code AND c.level = 3 AND c.region_id IS NULL AND c.task_def_id IS NULL ORDER BY c.id LIMIT 1;
    CONTINUE WHEN cid IS NULL;
    CONTINUE WHEN EXISTS (SELECT 1 FROM audit_log WHERE action = 'matrix_cell_update' AND entity_type = 'matrix_cell' AND entity_id = cid::text);
    CONTINUE WHEN (SELECT count(*) FROM matrix_cell_assignees a WHERE a.cell_id = cid) <> 1
               OR NOT EXISTS (SELECT 1 FROM matrix_cell_assignees a WHERE a.cell_id = cid AND a.kind = 'role' AND a.ref_id = old_id);
    DELETE FROM matrix_cell_assignees WHERE cell_id = cid AND kind = 'role' AND ref_id = old_id;
    INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES (cid, 'role', new_id) ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('matrix_holders_distinct_l2', 'workflow', NULL, jsonb_build_object('cells_changed', n),
            'P-L31: the approve holder of car_dispatcher and financial_advances differs from the entry holder (separation of duties); editable in the Responsibility Matrix.');
  END IF;
END $$;
