# Resource capacity planning (migration 0666, contract 0.15.595)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.
Owner approval relayed 2026-11-28 (expert suggestion list, item 2). No spec text existed, so the choices below are mine and are open to change.
Status (checked against main 2026-12-04): appears built, 5 of 5 identifiers and paths it names exist in the code.

No spec text existed, so the choices below are open to change.

## What it does
Crews and skills per region against the planned tasks, week by week. Settings > Screens > Capacity planning holds the inputs. The Capacity screen (Work group of the side menu) shows the result.

## Choices
- **Inputs are one guarded setting** (`capacity.plan`), written only through `admin_set_capacity_plan` (System Admin or an all-regions delegate of `settings` edit, reason, step-up, If-Match, audit `capacity_plan_update`). No new table, so no data-reset change.
- **Capacity** per week = crew size x working days per week x usable share. A crew with several skills splits its days evenly between them, so no day counts twice.
- **Demand** = open tasks (locked, open, entry, in review, in approval; not N/A) by planned date, else due date, times the person-days entered for the task definition code. A late task counts in the first week. Tasks with no effort entry are shown as "not estimated" and add no load. Tasks with no date are counted once, outside the weeks.
- **Status of a cell**: up to 85 % ok, up to 100 % tight, above 100 % over; demand with no crew is over.
- **Visibility**: the plan follows the Site Register and Reports view rights and their region scope. The menu entry appears with the Workload entry (both need `sites` and `reports`).
- **Not done**: no automatic effort from history, no per-person calendars, no leave. They can be added on the same setting.

## Checked connections
Region scope (`reportRegions` pattern), settings guard triggers, nav catalogue (`nav_item_catalogue` row, `NAV_KEYS`, derived like the workload), screen-settings gear, mock API, real API list, Arabic RTL and English.

## Resource levelling suggestions (C-093, contract 0.15.868, no migration)

Design to confirm with the owner. `GET /capacity/levelling` (optional `region_id`) is read only. It uses the same crews, skills, efforts, days per week and utilization as the plan. For each region and skill with a week above capacity it lists open tasks that could move to a later week of the horizon with room, never past the task due date and never overloading the target week (`apps/api/src/capacity/capacity-levelling.ts`, a pure function with its own test). Tasks with the most slack move first. Nothing is changed: the person sets the plan date on the task. The Capacity screen shows the list under the grid. No new setting, no new table, so the reset plan is untouched; rights are those of `GET /capacity/plan`.

## Workload link (view-mode item 2, 2026-11-28, 0.15.731)

The Workload screen (X5) weights its rows with the efforts of this plan: `GET /reports/workload` items and `no_holder` gain `days` (the open tasks summed by the person-days of their effort entries, one decimal) and `unestimated` (open tasks with no effort entry). Read through `capacity_plan_cfg()`: no new write path, no permission change, no migration. The web table gains a Load column with the heat-bar language and an unestimated chip, EN/AR. The weekly region/skill grid stays on the Capacity screen; per-person capacity and effort from history stay out.
