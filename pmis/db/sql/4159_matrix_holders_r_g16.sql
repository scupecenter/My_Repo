-- 4159_matrix_holders_r_g16: default Matrix holders for the eight registers without any (records review 2026-12-05, gap G-C1; unified-report point R-G16).
-- Mirror: db/sql/4159_matrix_holders_r_g16.sql (kept byte-identical).
--
-- incidents, lessons_learned, invoices, tools_equipment, contract_boq, warranty_dlp, car_dispatcher and financial_advances had no
-- matrix_cells row at all, so every approval fell through B10 to the System Admins. Open PR #3043 (migration 4148, same gap) seeds the
-- L1/L3 cells with NO holder; this migration names the default holders instead, so the rows approve without the admin having to fill
-- them first. The admin still edits every cell in the Responsibility Matrix.
--
-- Holder defaults (L1 = cell level 1, L2 = cell level 3: two fixed levels, owner decision 2026-11-01; the middle cell level 2 is a
-- leftover and is never seeded):
--   * car_dispatcher: L1 and L2 = FLEET_DISPATCHER. Migration 0824: the holder of the Car Dispatcher row is the Car Dispatcher.
--   * financial_advances: L1 and L2 = FIN_OFFICER. Owner answers Q508 (the Finance L1 holder records the disbursement, the Finance L2
--     holder approves it) and Q512 (expenses are approved by the Finance L2; a custodian never approves their own expenses).
--   * incidents: L1 = SITE_ENG_CW, SITE_ENG_TE; L2 = CW_TL, TE_TL (the Quality / Issue Log pattern of 0020 and 0035).
--   * lessons_learned: L1 = PROJ_SUPPORT; L2 = PM (the Risk Register pattern of 0020 and 0035: a project-level register).
--   * invoices: L1 = PROJ_SUPPORT; L2 = PM (money approval by the Project Manager, as for Contractors and Risks).
--   * tools_equipment: L1 = INV_SUP; L2 = PROJ_SUPPORT (the Warehouse pattern of 0020).
--   * contract_boq: L1 = PROJ_SUPPORT; L2 = CW_TL (the Procurement / GECOL / HLC pattern of Q90).
--   * warranty_dlp: L1 = SITE_ENG_TE, HOTO_ENG; L2 = TE_TL (the Readiness & Handover pattern of 0020 and 0035).
--   The six rows without an owner answer follow the 0020 convention (ASSUMPTION, open question Q85): the owning team enters, the Team
--   Lead of the stream (or the Project Manager for the project-level registers) approves.
--
-- Only missing cells are created and only holderless cells are filled: a cell the admin already filled is never overwritten, and a
-- second run writes nothing. Nothing is widened: no role, grant or permission change; the roles only gain the holders the Matrix
-- already resolves. acceptance_tests and tenders are NOT covered here: they were added after the 2026-12-05 review (migrations 1131
-- and 8260) and still seed empty; they are the same gap for a follow-up.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE r record; cid uuid; ids uuid[]; n_cells int := 0; n_filled int := 0;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('incidents',          1, ARRAY['SITE_ENG_CW', 'SITE_ENG_TE']),
    ('incidents',          3, ARRAY['CW_TL', 'TE_TL']),
    ('lessons_learned',    1, ARRAY['PROJ_SUPPORT']),
    ('lessons_learned',    3, ARRAY['PM']),
    ('invoices',           1, ARRAY['PROJ_SUPPORT']),
    ('invoices',           3, ARRAY['PM']),
    ('tools_equipment',    1, ARRAY['INV_SUP']),
    ('tools_equipment',    3, ARRAY['PROJ_SUPPORT']),
    ('contract_boq',       1, ARRAY['PROJ_SUPPORT']),
    ('contract_boq',       3, ARRAY['CW_TL']),
    ('warranty_dlp',       1, ARRAY['SITE_ENG_TE', 'HOTO_ENG']),
    ('warranty_dlp',       3, ARRAY['TE_TL']),
    ('car_dispatcher',     1, ARRAY['FLEET_DISPATCHER']),
    ('car_dispatcher',     3, ARRAY['FLEET_DISPATCHER']),
    ('financial_advances', 1, ARRAY['FIN_OFFICER']),
    ('financial_advances', 3, ARRAY['FIN_OFFICER'])
  ) AS v(code, lvl, role_codes) LOOP
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = r.code AND d.is_active AND d.enabled);
    SELECT coalesce(array_agg(ro.id ORDER BY ro.code COLLATE "C"), ARRAY[]::uuid[]) INTO ids FROM roles ro WHERE ro.code = ANY (r.role_codes) AND ro.can_hold_matrix_levels;
    CONTINUE WHEN cardinality(ids) = 0;
    SELECT c.id INTO cid FROM matrix_cells c WHERE c.register_key = r.code AND c.level = r.lvl AND c.region_id IS NULL AND c.task_def_id IS NULL ORDER BY c.id LIMIT 1;
    IF cid IS NULL THEN
      INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES (r.code, r.lvl, 'any_one', NULL, true, now()) RETURNING id INTO cid;
      n_cells := n_cells + 1;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM matrix_cell_assignees a WHERE a.cell_id = cid) THEN
      INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) SELECT cid, 'role', x FROM unnest(ids) AS x ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
      n_filled := n_filled + 1;
    END IF;
  END LOOP;
  IF n_cells > 0 OR n_filled > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('matrix_holders_r_g16_seeded', 'workflow', NULL, jsonb_build_object('cells_seeded', n_cells, 'cells_filled', n_filled),
            'R-G16 / G-C1: default L1/L2 holders of the 8 registers without any; editable in the Responsibility Matrix.');
  END IF;
END $$;
