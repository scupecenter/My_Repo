# Gap 30: the SLA end events check

Status: built in this PR (migration 4181, contract adds one read-only path).

## What it does
The four SLA end events (`gecol.installation_finish`, `hlc.installation_date`, `hlc.in_service_date`, `task.layout_submitted_date`) are written out in the code, in two CHECK constraints and in `sla_end_ref_valid()`. They are not read from `register_fields`, so renaming or hiding one of those fields would break a rule without any message.

Settings > SLA rules gets an "End events check" card. For each event it says whether the event still resolves:

| Event kind | What is checked |
| --- | --- |
| gecol and hlc | an active `register_fields` row of type date, and the typed column the SLA close reads in `gecol_records` or `hlc_records` |
| task.layout_submitted_date | the task value guard function `task_values_guard` |

States: ok, field gone, field hidden, field not a date, column missing, task value check missing. The card also shows how many SLA rules and rule-set rows use each event. A problem is shown in red, with a line that the rules using it cannot close their clock until it is fixed.

## API and data
`GET /settings/sla-end-events` (admin.settings view) calls `sla_end_events_health()`, a read-only definer function (owner pmis_definer, EXECUTE to pmis_definer and pmis_app, the 2772 pattern). No table, setting, permission key or role. The check sits on its own so the settings-reference health check (gap 8) can include it later.

## Not done on purpose
The list of end events stays in the code and the constraints (a new end event is still a migration). The check does not block saving a rule and does not repair anything.
