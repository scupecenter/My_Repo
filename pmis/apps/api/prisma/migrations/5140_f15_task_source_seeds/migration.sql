-- 5140_f15_task_source_seeds (F15, deep review area 4): the record -> task sources for the registers that close a task but had no source row. All rows are seeded OFF.
-- Mirror: db/sql/5140_f15_task_source_seeds.sql (kept identical).
--
-- What already exists and is NOT changed: register_task_sources (0019, Q43), reg_link_task / reg_complete_task / reg_source_matches, and the Settings > Registers > Task source
-- rules screen (0770), where the owner enables, hides or edits a rule. Nothing in the workflow logic changes.
-- The gap: only some registers had a source row, so a record of the other site registers never linked to or completed its task. The mapping below follows the owner's own task link
-- table (registers-and-streams.md 3.18), the site-creation feed (0155: A2 from TSSR Approved, A4 from LLD Approved Date), task_field_sources (0029: D15 from As-Built Date) and
-- template_task_rules (0051: Dismantle owns E1 to E3).
-- Seeds, five rows, each with is_active = false, so no rule fires until the owner turns it on in Settings:
--   rf_design   -> A2   TSSR approval                 date field tssr_approved
--   rf_design   -> A4   LLD approval                  date field lld_approved_date
--   acquisition -> A1   Site search, first candidate  date field candidate_submitted_date (SAR)
--   as_built    -> D15  As-Built                      date field as_built_date
--   dismantle   -> E1   Ready for dismantle (RFD)     date field rfd_date
-- Not seeded (the mapping is not agreed): A5 (later of two dates), E2 (two parts), E3 (warehouse, no site), B14 / B15 / D18, procurement D2 / B5, Quality and Change Control tasks.
-- No new table, role, permission key or grant. A row that exists is never changed (ON CONFLICT DO NOTHING), so an owner's edit survives. Idempotent.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order, is_active)
SELECT v.register_key, v.task_code, v.date_field, '{}'::jsonb, '{}'::jsonb, v.sort_order, false
FROM (VALUES
  ('rf_design',   'A2',  'tssr_approved',            10),
  ('rf_design',   'A4',  'lld_approved_date',        20),
  ('acquisition', 'A1',  'candidate_submitted_date', 20),
  ('as_built',    'D15', 'as_built_date',            10),
  ('dismantle',   'E1',  'rfd_date',                 10)
) AS v(register_key, task_code, date_field, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, task_code) DO NOTHING;
