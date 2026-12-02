# Links and relations gap 15: absence read by the order form, the daily plan and the workload view

Status: built in this PR (migration 4131, contract 0.15.4131).

## What it does
Absences (B12b, table `absences`) were informational only. Three optional warnings now read them. Each is a switch in `ui.features` section `absence_warnings`, off by default, set in Settings > Interface (admin, reason, audit). A warning never blocks a save and never moves work: reassignment stays the lead's decision.

| Switch | Where | Warning |
| --- | --- | --- |
| assignments | Procurement order form (`GET /registers/procurement/save-warnings`) | kind `member_absent` for each team member with an absence overlapping planned_start to planned_end |
| daily_plan | Daily Plan row | `assignee_absent` is true when the assignee has an absence on the plan date; the row dialog shows a note |
| capacity | Workload view (`GET /reports/workload`) | `absent_today` and `absent_until` per person; a chip in the table |

## Privacy
`absence_cover(users, from, to)` uses `rsn_visible_absences()`: a person sees their own absences and those of the people they lead, nothing else. It returns only user, first day and last day, never the kind (sick, annual) or the note. For anybody else the warning is simply absent.

## Data
No table, column, permission key or role. One internal function `absence_warn_on`, one function `absence_cover` (EXECUTE to pmis_app), three functions patched in place and idempotently (`ui_features_seed`, `ui_features_validate`, `register_save_warnings`, `dp_row_json`).

## Not done on purpose
No block, no automatic reassignment. A per-person capacity limit is gap 36 (own PR).
