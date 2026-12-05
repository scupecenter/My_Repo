# AUTO-G12: task-source rows for the other registers

Status: built, proposed rows seeded INACTIVE. Migration 8024.

## What exists
`register_task_sources` says which register record is the source of which task (0019, Q43). On submit the first matching row whose task is open links the record to the task (`reg_link_task`); the final approval gives the task its date and approves it (`reg_complete_task`). Active rows today: procurement B1 B2 C3, permits_hse B3 D1, gecol C1 C2, hlc C4.
The rows are edited in Settings (0770): add a row, choose register, task, date field and conditions, switch it on or off, with a reason and an audit entry. Nothing is hard-coded.

## What this adds
Four proposed rows (three registers), `is_active = false`, so no behaviour changes until the owner switches one on in Settings > Registers > Task source rules. Every reader filters on `is_active`.

| Register | Task | Date field | Note |
|---|---|---|---|
| as_built | D15 As-Built | as_built_date | the As-Built record's date closes D15 |
| dismantle | E1 Ready for dismantle (RFD) | rfd_date | RFD date |
| dismantle | E2 Dismantle (CW and TE) | work_end_date | work end date |
| readiness_handover | D17 Launch, material reconciliation, HOTO package, O&M acceptance | hoto_package_actual_date | the actual HOTO package date closes D17 (O&M acceptance date is a possible alternative) |

All three registers are currently disabled (`enabled = false`). The rows only matter once the register is enabled.

## Decisions for Ahmed
1. Switch on D15 from as_built? (D15 is today closed by hand, TE vendor party.)
2. Switch on E1 and E2 from dismantle? E1 and E2 are not counted tasks.
   Switch on D17 from readiness_handover, and with which date: hoto_package_actual_date or om_acceptance_date?
3. Registers with no date field that could close a task, not seeded: contractors (safety_cert_expiry is an expiry), quality, issues (delay_date is not a completion), risks, change_control (suspension and resumption dates), meetings, warehouse (not site scoped, the save door refuses it). Which of these should create tasks, and from which task code and field?
4. For rows switched on, conditions (`data_eq`, `data_in`) can narrow them, for example by record type.

## Not changed
No new table, column, function, permission key or grant. The save door (`admin_save_register_task_sources`) and the Settings screen are unchanged.
