# F15: task source rules for the registers that close a task (seeded off)

Status: built (migration 5140). Source: deep review area 4, finding F15.

## The gap
`register_task_sources` (0019, Q43) says which register record is the source of which task. Only some registers had a row, so records of the others never linked to or completed a task. The review parked it until the mapping (record to task code) was agreed. The Settings screen for the rules already exists (0770), so the work is rows, not code.

## What can be a source
Only a site-scoped register. `reg_link_task` returns nothing for a record without a site and the Settings save refuses a register without one. Warehouse, risks, meetings, contractors, car dispatcher and contract BOQ cannot be sources. Warehouse tasks are driven by the DN / RN, not by this mechanism.

## Seeds (five rows, `is_active = false`)
| Register | Task | Date field | Ground |
|---|---|---|---|
| rf_design | A2 TSSR approval | tssr_approved | 0155 feeds A2 from it; registers-and-streams 3.18 |
| rf_design | A4 LLD approval | lld_approved_date | 0155 feeds A4 from it; 3.18 |
| acquisition | A1 Site search and first candidate (SAR) | candidate_submitted_date | 3.18; the field is the SAR date |
| as_built | D15 As-Built | as_built_date | task_field_sources (0029) already shows it as D15 / EF |
| dismantle | E1 Ready for dismantle (RFD) | rfd_date | 3.18; template_task_rules (0051): Dismantle owns E1 to E3 |

A row that exists is left alone (`ON CONFLICT DO NOTHING`), so an owner's edit survives. No condition is set: any approved record with the date linked to the open task of its site, the first one wins, and an approved task is never reopened or re-dated.

## Held (the mapping is not agreed)
A5 (the later of two dates), E2 (two parts, CW and TE), E3 (warehouse), B14 / B15 / D18 (warranty kinds do not map to CW / TE), procurement D2 / B5, Quality and Change Control tasks.

## Settings and permissions
Controlled in Settings > Registers > Task source rules (existing screen, reason, If-Match and audit unchanged). Off by default. No new table, role, permission key, grant or RLS change.

## Tests
`apps/api/test/f15-task-source-seeds.test.ts`: for each row, it exists, is off, points at a date field of its register and an active task; turned on in a rolled-back transaction it matches a record with the date and stops matching without it.
