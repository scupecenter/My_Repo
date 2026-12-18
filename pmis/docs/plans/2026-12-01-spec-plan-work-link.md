# Spec: Plan row to Work link (work type, tasks per row, end-of-day carry-over)

Status: spec only, no SQL or code in this PR. Numbers 1533 to 1535 are held for the build.

## What exists now (checked in the code)
- `daily_plans` (region, day) and `daily_plan_rows` (one per site, `origin` auto or added, `removed`, `overrides` jsonb, reason, remark) from `db/sql/148_daily_plan.sql`. Row security by region, no right for the app role; every write goes through definer doors (`dp_add_site`, `dp_save_row`, `dp_remove_site`) that the app role may execute.
- The Plan columns `planned_work` and `actual_work` are computed when the row is read (`dp_row_auto` in 148): the tasks of the site with `planned_date` or `planned_start` on the day (planned) and `actual_date` on the day (actual), plus Procurement field-work orders covering the day. Nothing is stored per task, so the plan cannot say "these tasks, and these were carried over".
- Task types are `task_definitions` (code, stage, name EN/AR, condition rule) and per-site `task_instances` (state, planned and actual dates, holder). The stage of a task is `stage_id`.
- "Ready" inputs already exist: assignment (Procurement `members`, site requests register), vehicle (Car Dispatcher booking), procurement (approved order) and access (permit or B3). `trip_blockers` / `field_trip_status` (0825, 1077) read the same facts and the switches `daily_plan.settings.request_gate`.
- Done work is already recorded by the engineer in the task itself (`actual_date`, state submitted or approved). The Site Daily Report (#978) is a narrative and progress record per day; it is not the task completion.

## The request, point by point (Ahmed, 2026-12-01)
1. First column "Work type". Per work type the tasks defined in the system for that type appear (same for equipment installations).
2. All of those tasks are selected by default. The Plan creator can remove or add.
3. End of day the engineer enters what was done. Done tasks deduct from the Plan by a direct Plan to Work link. Only the rest carries to the next day.
4. Repeats until all tasks of the stage are done. Then the site leaves the Plan for that stage and appears in later stages. The site stays open to the assigned engineer for the whole stage.
5. Defaults are configurable in Settings. Reuse the existing task definitions and the existing workflow grants. Each task has a "ready" state (assignment, vehicle, procurement, access).

## Design (smallest change)
### Work type (point 1)
A work type is a named list in Settings, not a table: `daily_plan.settings.work_types` = [{key, name_en, name_ar, stream (CW or TE), stage_codes[] or task_codes[]}]. The default list is seeded from the existing stages (for example one work type per stage of each stream). The task list of a work type is read live from `task_definitions` (active, applicable by the site's condition rule), so a new task type shows up with no edit. The column `daily_plan_rows.work_type` (text, key into the list) stores the pick.

### Tasks on the row (points 2 and 3)
New table `daily_plan_row_tasks`: `row_id`, `task_instance_id`, `source` (default, added), `removed` (the creator unticked it), `carried_from` (date, null for a task first planned that day), `done_on` (date, set from the task's `actual_date`). One row per (row, task instance). Selecting a work type inserts every applicable open task as `default`, ticked. The creator unticks (`removed` true) or adds another open task of the site (`added`).
- Done link: a task counts as done when its `task_instances.actual_date` is set and its state is submitted or approved (the existing meaning of "actual work"). The link is by `task_instance_id`, so no copy of data and no second entry for the engineer. If the engineer's entry is the task itself, nothing new is typed; if Ahmed wants a separate end-of-day form, see open question 1.
- Carry-over: a daily job (existing daily job, new definer function `dp_carry_forward(p_day)`) creates the next day's row for each site with ticked tasks still open, copies only those tasks with `carried_from` set, and leaves done tasks on the old day. The next day's row is created only when the plan for that region and day exists or is auto-created by the existing "create plan" rule; it never writes a locked day.

### Stage end (point 4)
No stored flag. The site is listed for a stage while at least one applicable task of that stage is open (the same test the Create plan list already uses for "unfinished work"). When all are done the site drops out of that stage's carry-over and appears under later stages by the same rule. "Open to the assigned engineer for the whole stage": the engineer's access follows the existing assignment and workflow grants, which do not depend on the day plan. Nothing is added; this spec only checks that the Plan never hides a site from its assigned engineer (open question 2).

### Ready state per task (point 5)
Computed, not stored: a task is ready when the site has an approved procurement/assignment, an access permit, and (if the task needs one) a vehicle booking. It reuses the helpers behind `trip_blockers` and the switches `request_gate`. Shown as a dot per task (green, yellow, red) with the missing item named; it blocks nothing unless the existing gate says so.

### Settings (point 5)
In the existing Settings > My Work > Daily Plan: `work_types` list, `select_all_default` (true), `carry_over` (true), `ready_check` {assignment, vehicle, procurement, access} (all on). Stored in `daily_plan.settings` by an in-place patch of `dp_cfg()` and `admin_set_daily_plan_settings` (the 1077 pattern, anchor checks that raise).

## DB changes needed (for Ahmed's yes; nothing built before it)
1. New table `daily_plan_row_tasks` as above. Row security by region like `daily_plan_rows` (select policy only); `REVOKE ALL` from the app role; `GRANT SELECT, INSERT, UPDATE, DELETE` to the definer role. Add to the data reset plan (`data_reset_plan`) in place.
2. New column `daily_plan_rows.work_type text` (nullable, no default). No new table for work types.
3. In-place patches (same owner and grants as today): `dp_cfg`, `admin_set_daily_plan_settings`, `dp_row_auto` (planned and actual read from the new table when a row has tasks, else the old rule, so old plans do not change).
4. New definer doors, each `EXECUTE` to the app role (same shape as `dp_save_row`): `dp_row_set_work_type(row, key)`, `dp_row_task_set(row, task_instance, ticked)`, `dp_row_tasks_json(row)`. The carry-over function `dp_carry_forward(date)` is called by the daily job and needs no app grant if it is called from inside an existing granted function (the pattern of the R13/R14 reminders, #1581); otherwise one more EXECUTE grant. Exact grant list will be sent before the build.
5. No new permission key and no change to workflow grants; the doors check the same L1 (entry) of the region and the day lock as `dp_save_row`.
Migrations: 1533 (table, column, RLS, reset plan), 1534 (doors, settings patches), 1535 (carry-over and `dp_row_auto` patch).

## Not covered
- Changing approval, SLA or milestone rules. Creating tasks. Any AI feature.
- Cost, hours or crew planning (ENG-16 is separate).

## Decisions (answered 2026-12-01, relayed by Main)
1. The engineer's end-of-day entry is the existing task submit. One entry, no separate form; done tasks deduct from the Plan through the task link.
2. A site stays open to the assigned engineer by assignment only: the My Work list and the edit rights both follow the active assignment until the stage tasks are done (rule VIS-1). Nothing is added.
3. Default work types: one per stage of each stream (equipment installations are the TE stream). The list is editable in Settings from day one.

## Build notes (migrations 1533 to 1535)
- 1533: table `daily_plan_row_tasks` (RLS by region, no right for the app role) and column `daily_plan_rows.work_type`. `data_reset_plan()` patched in place.
- 1534: doors `dp_row_set_work_type`, `dp_row_task_set`, `dp_row_tasks_json`; Settings keys `work_types`, `select_all_default`, `carry_over`, `ready_check` (in place patches of `dp_cfg` and `admin_set_daily_plan_settings`). With an empty `work_types` list the work types are the stages of the published workflow.
- 1535: `dp_row_json` counts the ticked tasks (planned = ticked, actual = ticked and submitted with an actual date); `dp_carry_forward(date)` is called from `dp_tick`.
- The work type is shown beside the Site ID and chosen in the row dialog, not as a new table column: the column list is a closed set on the server and the Excel export keeps the owner column order. A new column would be a later, separate change.
- `daily_plan_rows.plan_type` (migration 0826, the PlanItemType list) is a different field and is unchanged. `work_type` is the stage the row works on.
- A row that is not stored yet (auto-filled and never saved) must be saved once before a work type can be chosen.
