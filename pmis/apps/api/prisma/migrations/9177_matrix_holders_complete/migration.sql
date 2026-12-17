-- 9177_matrix_holders_complete: default Matrix holders for every remaining register row (isolated test 2026-12-12:
-- coverage 0/518 ok, 280 empty, 238 no active holder; approval fell back to System Admins).
-- Mirror: db/sql/9177_matrix_holders_complete.sql (kept byte-identical).
-- Completes 4159 (8 registers): acceptance_tests, tenders, permits_hse_om and every other active register row
-- that still has a missing or holderless default cell gets named role holders (owning team enters, stream
-- Team Lead / Project Manager approves — the 0020 convention). Only missing cells are created and only
-- holderless cells are filled: an admin choice is never overwritten, a second run writes nothing.
-- No role, grant or permission change. "No active holder" after this is a staffing state (nobody assigned the
-- role yet), surfaced by GET /matrix/coverage with coverage_percent and the matrix.coverage_gate setting.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('matrix.coverage_gate', '{"enabled": false, "min_percent": 100, "block_publish": false}'::jsonb,
        'Responsibility Matrix coverage gate {enabled, min_percent, block_publish}: OFF by default. When enabled, coverage below min_percent is flagged in Settings; block_publish also refuses publishing a workflow version with empty cells.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE r record; cid uuid; ids uuid[]; n_cells int := 0; n_filled int := 0;
BEGIN
  FOR r IN
    SELECT code, lvl, role_codes FROM (VALUES
      ('acceptance_tests',   1, ARRAY['SITE_ENG_CW','SITE_ENG_TE']),
      ('acceptance_tests',   3, ARRAY['CW_TL','TE_TL']),
      ('tenders',            1, ARRAY['PROJ_SUPPORT']),
      ('tenders',            3, ARRAY['PM']),
      ('permits_hse_om',     1, ARRAY['SITE_ENG_TE']),
      ('permits_hse_om',     3, ARRAY['TE_TL']),
      ('site_creation',      1, ARRAY['PROJ_SUPPORT']),
      ('site_creation',      3, ARRAY['PM']),
      ('contractors',        1, ARRAY['PROJ_SUPPORT']),
      ('contractors',        3, ARRAY['PM']),
      ('rf_design',          1, ARRAY['RF_ENG']),
      ('rf_design',          3, ARRAY['RFD_ACQ_TL']),
      ('acquisition',        1, ARRAY['ACQ_TEAM']),
      ('acquisition',        3, ARRAY['RFD_ACQ_TL']),
      ('warehouse',          1, ARRAY['INV_SUP']),
      ('warehouse',          3, ARRAY['PROJ_SUPPORT']),
      ('quality',            1, ARRAY['SITE_ENG_CW','SITE_ENG_TE']),
      ('quality',            3, ARRAY['CW_TL','TE_TL']),
      ('quality_te',         1, ARRAY['SITE_ENG_TE']),
      ('quality_te',         3, ARRAY['TE_TL']),
      ('issues',             1, ARRAY['SITE_ENG_CW','SITE_ENG_TE']),
      ('issues',             3, ARRAY['CW_TL','TE_TL']),
      ('risks',              1, ARRAY['PROJ_SUPPORT']),
      ('risks',              3, ARRAY['PM']),
      ('change_control',     1, ARRAY['PROJ_SUPPORT']),
      ('change_control',     3, ARRAY['PM']),
      ('readiness_handover', 1, ARRAY['SITE_ENG_TE','HOTO_ENG']),
      ('readiness_handover', 3, ARRAY['TE_TL']),
      ('as_built',           1, ARRAY['SITE_ENG_CW','SITE_ENG_TE']),
      ('as_built',           3, ARRAY['CW_TL','TE_TL']),
      ('meetings',           1, ARRAY['PROJ_SUPPORT']),
      ('meetings',           3, ARRAY['PM']),
      ('deliverables',       1, ARRAY['PROJ_SUPPORT']),
      ('deliverables',       3, ARRAY['PM']),
      ('daily_plan',         1, ARRAY['SITE_ENG_CW','SITE_ENG_TE']),
      ('daily_plan',         3, ARRAY['CW_TL','TE_TL'])
    ) AS v(code, lvl, role_codes)
    UNION ALL
    -- Generic completion: any other active register row still missing/holderless gets the project pattern,
    -- so a register added later never silently approves through the System Admin fallback.
    SELECT d.register_key, lv.lvl,
           CASE WHEN lv.lvl = 1 THEN ARRAY['PROJ_SUPPORT'] ELSE ARRAY['PM'] END
    FROM register_definitions d CROSS JOIN (VALUES (1), (3)) AS lv(lvl)
    WHERE d.is_active AND d.enabled
      AND NOT EXISTS (
        SELECT 1 FROM matrix_cells c JOIN matrix_cell_assignees a ON a.cell_id = c.id
        WHERE c.register_key = d.register_key AND c.level = lv.lvl
          AND c.region_id IS NULL AND c.task_def_id IS NULL AND c.retired_at IS NULL)
  LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = r.code AND d.is_active AND d.enabled);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids
      FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    CONTINUE WHEN cardinality(ids) = 0;
    SELECT c.id INTO cid FROM matrix_cells c
     WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL AND c.task_def_id IS NULL AND c.retired_at IS NULL
     ORDER BY c.id LIMIT 1;
    IF cid IS NULL THEN
      INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
      VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
      n_cells := n_cells + 1;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM matrix_cell_assignees a WHERE a.cell_id = cid) THEN
      INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
      SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
      n_filled := n_filled + 1;
    END IF;
  END LOOP;
  IF n_cells > 0 OR n_filled > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('matrix_holders_complete_seeded', 'workflow', NULL,
            jsonb_build_object('cells_seeded', n_cells, 'cells_filled', n_filled),
            'Matrix completion: default L1/L2 holders for every register row; editable in the Responsibility Matrix.');
  END IF;
END $$;
