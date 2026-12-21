# Automation 4: task source rules in Settings

Status: built (migration 0770, contract 0.15.646).

## What already exists
Migration 0019 (Q43) has the table `register_task_sources`: which register record is the source of which task. At the submission of a record, `reg_link_task` links it to the first matching task that is still open. At the final approval, `reg_complete_task` gives the task the date of the chosen field and approves it. A row can carry conditions: `data_eq` (a field equals a value) and `data_in` (a field is one of several values). Today the six seeded rows say: Procurement PR date closes B1, Procurement PO/WO date closes B2, Access permits close B3 and D1, Grid Power-on closes C2, Optical Fiber TX link tested closes C4.

## The gap
The rows could only be changed by a migration, so a later order status (for example Delivered) could not move a linked task.

## What this adds
Only the edit door and the read of the same table. No workflow logic changes.
- Settings > Registers > Task source rules: register, task, condition (a field and its values, optional) and the date field. A rule is hidden, never deleted. Reason, If-Match, audit (`register_task_sources_update`).
- `register_task_sources_json()` and `admin_save_register_task_sources()` check that the register is active and has a site, the task exists, the date field is a date field of the register, and every condition names a field of the register.
- Seeds: nothing is added. The six rows stay as they are, so no new rule fires until the owner writes one.

## Choices
- Open tasks only. A new approved version of an order is linked and completes a task only through the unchanged path, so an approved task is never reopened or re-dated and a future date is still refused.
- One row per register and task (the existing key). Several statuses go in one rule as a list.
- Existing rows can change the date field, the hide flag and (by adding the row again) the condition; their conditions are shown in plain words.
- Import and export templates are not added: the table is a handful of configuration rows that carry conditions, like the register rules; the Settings screen is the entry point. The rows are in the data reset plan (config).

## Connections
Register fields (conditions, date field), task definitions (the task), the record (linked at submission), the task (date and approval at final approval), audit log.

## G12: record-to-task for the other registers (migration 4275)

Before this, 14 rows across 6 registers (procurement B1, B2, C3, MOB-1, MOB-2, MOB-5; permits_hse B3, D1; gecol C1, C2; hlc C4; acquisition A3; readiness_handover D17, Z1). Migration 4275 adds 6 rows (20 rows, 10 registers), seeded inactive (switched on by the owner in Settings), each pinned by the task catalogue's Master column to a date field of the register:

| Register | Task | Date field | Evidence |
|---|---|---|---|
| acquisition | A1 Site search and first candidate (SAR) | candidate_submitted_date | Master: Acquisition Candidate Submitted Date (SAR) |
| rf_design | A2 TSSR approval | tssr_approved | Master: TSSR Submitted / TSSR Approved Date |
| rf_design | A4 LLD approval | lld_approved_date | Master: LLD Approved Date |
| rf_design | A5 MW LOS survey and link budget | mw_los_survey_date | Master: MW LOS Survey Date |
| dismantle | E1 Ready for dismantle (RFD) | rfd_date | Master FN Site CW RFD / FS Site TE RFD |
| as_built | D15 As-Built | as_built_date | Master EF As-Built Date |

No `data_eq` / `data_in` on the new rows: the date field itself is the guard (`reg_source_matches` refuses a record whose source date is empty), the pattern of gecol C2 and hlc C4. rf_design is one record per site, so A2, A4 and A5 link from successive versions of the same record, the way procurement links B1 then B2. A5 is HUB / Terminal only; for other site types the task is N/A and the engine skips it. E1 takes the first part's RFD (cw or te), the engine's first-match rule.

Deliberately not mapped (no safe fixed row exists): warranty_dlp → B15 / D18 (WarrantyKind is SiteDlp / Equipment, not CW / TE, so no row can tell the CW FAC date from the TE FAC date); dismantle → E2 (spans both parts; first-part-wins would close it while the other part is still open); dismantle → E3 (the RN lives in Warehouse); change_control (no task-date field; suspension / resumption shift gates); contract_boq (no date field); deliverables (the task varies per row); permits_hse_acq / om / te, procurement_hlc, quality / quality_te (scope rows sharing another register's fields; B3 / D1 / C3 already cover the task-relevant types; CAA feeds MS1, PTW dates feed gates G3 / G5); B14 (computed, not a task for approval); incidents, issues, risks, lessons_learned, invoices, contractors, tools_equipment, car_dispatcher, financial_advances, daily_plan, site_creation, scope_from, meetings, warehouse (no workflow task closes on their dates).

### What can be a source (F15 grounds, merged here)
Only a site-scoped register. `reg_link_task` returns nothing for a record without a site and the Settings save refuses a register without one. Warehouse, risks, meetings, contractors, car dispatcher and contract BOQ cannot be sources. Warehouse tasks are driven by the DN / RN, not by this mechanism.

Grounds: rf_design A2 and A4 are fed from the same fields by 0155 (registers-and-streams 3.18); acquisition A1 is the SAR date (3.18); as_built D15 already shows in task_field_sources (0029); dismantle E1 follows template_task_rules (0051), where Dismantle owns E1 to E3.

### Seeded off
All six rows are `is_active = false`. The owner turns each on in Settings > Registers > Task source rules (existing screen, reason, If-Match and audit unchanged). A row that exists is left alone (`ON CONFLICT DO NOTHING`), so an owner's edit survives, and a row is inserted only when its register, its date field and its task exist.

### Held (the mapping is not agreed)
E2 (two parts, CW and TE), E3 (warehouse), B14 / B15 / D18 (warranty kinds do not map to CW / TE), procurement D2 / B5, Quality and Change Control tasks.

### Tests
`apps/api/test/g12-task-source-seeds.test.ts`: for each row, it exists, is off, points at a date field of its register and an active task; turned on in a rolled-back transaction it matches a record with the date and stops matching without it.

### Decisions for Ahmed (carried from the task source proposals)
1. Switch on D15 from as_built? (D15 is today closed by hand, TE vendor party.) Switch on E1 from dismantle? E1 is not a counted task.
2. E2 is not seeded (it spans the CW and TE parts) and D17 is not seeded (an active row from 0062 already closes it from readiness_handover with om_acceptance_date; hoto_package_actual_date is a possible alternative date).
3. Registers with no date field that could close a task are not seeded: contractors (safety_cert_expiry is an expiry), quality, issues (delay_date is not a completion), risks, change_control (suspension and resumption dates), meetings, warehouse (not site scoped, the save door refuses it). Which of these should create tasks, and from which task code and field?
4. For rows switched on, conditions (`data_eq`, `data_in`) can narrow them, for example by record type.
5. The dismantle, as_built and rf_design registers may still be disabled (`enabled = false`); the rows only matter once the register is enabled.
6. Not changed: no new table, column, function, permission key or grant. The save door (`admin_save_register_task_sources`) and the Settings screen are unchanged.
7. Open question, warehouse E3 ('Return to warehouse'): which warehouse date closes it (`doc_date` was proposed, not agreed)? Warehouse is not site scoped, so `reg_link_task` cannot link a record to the task of a site and the Settings save refuses the register. It needs another route, or a site on the document.
8. Open question, warranty_dlp B14 (CW DLP period): B14 is a computed task, not an approval task, so a register approval should not close it. Should the warranty record drive it at all, and from which date (`start_date` was proposed)? warranty_dlp also holds equipment warranties (kind SiteDlp or Equipment), so a condition on the kind would be needed.
