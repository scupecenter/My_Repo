-- 4275_record_task_sources_other_registers (full-automation gap G12): record-to-task for the other registers.
-- Mirror: db/sql/4275_record_task_sources_other_registers.sql (kept byte-identical).
--
-- What already exists: register_task_sources (0019, Q43) says which register record is the source of which task.
-- At the submission of a record, reg_link_task links it to the first matching row whose task is still open; at the
-- final approval, reg_complete_task gives the task the record's date and approves it. The seeded rows so far are 14
-- across 6 registers: procurement (B1, B2, C3, MOB-1, MOB-2, MOB-5), permits_hse (B3, D1), gecol (C1, C2),
-- hlc (C4), acquisition (A3), readiness_handover (D17, Z1). Settings (0770, automation item 4) edits the same table.
--
-- Each row is added only when its register exists (the table has a foreign key to register_definitions), the date field is a date field of it and the task is defined.
-- The rows are seeded INACTIVE (is_active = false): nothing fires until the owner switches one on in Settings > Registers > Task source rules.
-- This migration adds the 6 rows whose task code the task catalogue (pmis/docs/spec/task-catalogue.csv, master_columns)
-- pins to a date field of the register, following the existing pattern exactly (one row per register and task, the date
-- field itself is the guard: reg_source_matches refuses a record whose source date is empty, so no data_eq is needed
-- where the date alone identifies the event; ON CONFLICT DO NOTHING, so a re-run is a no-op):
--   acquisition       A1  candidate_submitted_date   sort 5   A1 "Site search and first candidate (SAR)": the Master
--     column is the Acquisition Candidate Submitted Date (SAR). The SAR is the candidate record; the first candidate
--     submitted links A1. (The RF & Design Search Ring Received date is A1's SLA start, not its task date.)
--   rf_design         A2  tssr_approved              sort 10  A2 "TSSR approval": Master "TSSR Submitted / TSSR Approved Date".
--   rf_design         A4  lld_approved_date          sort 20  A4 "LLD approval": Master "LLD Approved Date".
--   rf_design         A5  mw_los_survey_date         sort 30  A5 "MW LOS survey and link budget": Master "MW LOS Survey Date".
--     rf_design is one record per site, so the three tasks link from successive versions of the same record, the way
--     procurement links B1 then B2 (first matching open task wins, sort_order then task_code). A5 applies to HUB /
--     Terminal only; for other site types the task is N/A and the engine skips it, so no condition is needed.
--   dismantle         E1  rfd_date                   sort 10  E1 "Ready for dismantle (RFD)": Master FN (Site CW RFD) /
--     FS (Site TE RFD). The first part (cw or te) whose RFD is submitted links E1, the engine's own first-match rule.
--   as_built          D15 as_built_date              sort 10  D15 "As-Built": Master EF "As-Built Date".
--
-- Deliberately NOT mapped (no safe fixed row exists; seeding one would close the wrong task or close it early):
--   warranty_dlp B15 / D18: WarrantyKind is SiteDlp / Equipment, not CW / TE, so no fixed row can tell the CW FAC
--     date (Master FE) from the TE FAC date (Master FJ). Needs a CW/TE discriminator on the register first.
--   dismantle E2: E2 "Dismantle (CW and TE)" spans both parts; first-part-wins would close it while the other part
--     is still open. Needs a both-parts-closed rule the engine cannot express (one task per record).
--   dismantle E3: the RN lives in Warehouse (Q50, Q101); no dismantle date feeds E3.
--   change_control: no task-date field (suspension_start / resumption_date shift gates, they close no task; the D10b
--     cutover-window approval date is not a change_control field).
--   contract_boq: no date field at all.
--   deliverables: the task varies per row (task_code is row data); a deliverable is evidence for a task, not the
--     source that closes it.
--   permits_hse_acq / permits_hse_om / permits_hse_te, procurement_hlc, quality / quality_te: matrix / scope rows,
--     not separate registers; they share the permits_hse / procurement fields. B3 / D1 / C3 already cover the
--     task-relevant types. The CAA permit feeds MS1 (a computed milestone, never a task) and PTW dates feed gates
--     G3 / G5, not tasks.
--   B14: computed (CW PAC + 90 days), not a task for approval.
--   incidents, issues, risks, lessons_learned, invoices, contractors, tools_equipment, car_dispatcher,
--     financial_advances, daily_plan, site_creation, scope_from, meetings, warehouse: no workflow task closes on
--     any of their dates (issues block tasks, they never close one; warehouse is disabled).
--   readiness_handover, gecol, hlc, procurement, permits_hse: already mapped; their remaining dates feed gates and
--     milestone conditions (G6 commissioning power safe, D10 / MS6 uplink ready), not tasks.
-- The table stays in data_reset_plan() (config, KEEP); no new table, no function, no permission key, no role.
INSERT INTO register_task_sources (register_key, task_code, date_field, data_eq, data_in, sort_order, is_active)
SELECT v.register_key, v.task_code, v.date_field, '{}'::jsonb, '{}'::jsonb, v.sort_order, false
FROM (VALUES
  ('acquisition', 'A1', 'candidate_submitted_date', 5),
  ('rf_design', 'A2', 'tssr_approved', 10),
  ('rf_design', 'A4', 'lld_approved_date', 20),
  ('rf_design', 'A5', 'mw_los_survey_date', 30),
  ('dismantle', 'E1', 'rfd_date', 10),
  ('as_built', 'D15', 'as_built_date', 10)
) AS v(register_key, task_code, date_field, sort_order)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = v.register_key AND f.code = v.date_field AND f.field_type = 'date')
  AND EXISTS (SELECT 1 FROM public.task_definitions td WHERE td.code = v.task_code)
ON CONFLICT (register_key, task_code) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('g12_record_task_sources_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4275, 'gap', 'G12',
                           'rows', jsonb_build_array('acquisition/A1', 'rf_design/A2', 'rf_design/A4', 'rf_design/A5', 'dismantle/E1', 'as_built/D15'),
                           'not_mapped', jsonb_build_array('warranty_dlp B15/D18 (no CW/TE discriminator)', 'dismantle E2 (spans both parts)', 'dismantle E3 (RN in Warehouse)', 'change_control (no task-date field)', 'contract_boq (no date field)', 'deliverables (task varies per row)')),
        'Full-automation gap G12 (migration 4275): record-to-task for the other registers.');
