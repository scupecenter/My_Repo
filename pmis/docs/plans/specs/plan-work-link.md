# Link a daily plan row to work (PW-1)

## Covered
- Link a daily plan row to work: choose the work type and a task list by readiness point, and count the selected tasks in the plan.
- Unfinished tasks carry over to the next working day.
- Settings for work types.

## Excluded
- No change to plan approval flow; no permission change beyond the three execution permissions documented in migration 1534; no deployment.

## Connections checked
- New table `daily_plan_row_tasks` and `work_type` column (migrations 1533 to 1535 with byte-identical db/sql mirrors); settings persistence; i18n EN/AR.

## Docs
- Changelog fragment `2026-12-02-pw1-plan-work-link.md`; plan `docs/plans/2026-12-01-spec-plan-work-link.md`.

## Registers adjusted
- Daily plan rows: new work link fields; unfinished-task carry-over.

## Rollout
- Migrations 1533-1535, additive only. Not run locally; CI is the first run.
