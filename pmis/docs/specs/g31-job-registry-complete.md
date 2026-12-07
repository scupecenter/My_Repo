# Gap 31: the Jobs list is complete

Status: built in this PR (migration 4180, no contract change).

## What it does
The scheduler list (Logs > Job runs, and read-only on Settings > Data > Schedules) had nine steps. Four more steps run in the scheduler and were missing, so an admin could not pause them. Each now has a row, and the service asks `job_enabled(code)` before the step.

| Code | Step | Cadence shown |
| --- | --- | --- |
| alert_rules | the generic alert rules (in-app notices) | daily |
| link_triggers | link triggers, which only propose | daily |
| calendar_year_reset | the new-year reset of the calendar confirmation | daily |
| dashboard_snapshot | the weekly dashboard snapshot | daily |

Every row starts ON, so nothing changes until an admin switches one off, with a reason, in the existing list. A switched-off step returns 0 and writes no job_runs row.

## Not done on purpose
The core of the daily job (SLA due sets and the tentative reminders) is not in the list. The SLA clock must not be switchable from here. The core hourly policy step is already in the list (1097).

## Data
Seed rows in `job_registry` only (ON CONFLICT DO NOTHING). No table, function, permission key or role. The existing save keeps its rules (admin.settings edit, all regions, a reason, version, audit `job_registry_update`).
