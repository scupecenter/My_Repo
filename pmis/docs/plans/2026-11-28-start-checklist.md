# Project start checklist (contract 0.15.660)

Status (checked against main 2026-12-09): 6 of 6 points executed, 0 open.

## Done (verified 2026-12-09)

## What it does
- Settings > Data > Project start checklist (admin only): the standard set-up of a new project, read from live state on every open.
- Items: default work calendar, holidays of this year, SLA rule sets, published weights, mail notification kinds, alert rules, register links, budgets (Finance hub), active users. Each shows done or to do, a count, and a link to the Settings screen that owns it.
- `GET /settings/start-checklist`. Read only.

## Choices (proposals, recorded)
- Read only, no table, no migration: no reset-plan change and no new right. Setting values stay with their own screens, so rights and audit are unchanged.
- Phase 2, "apply a standard set" in one click, is not built: it would write through the existing audited setters and needs the owner's choice of the standard values.
- Optional tables are read with a `to_regclass` guard.

## Out of scope
Per-project checklists, assignment of steps to people, and any write.
