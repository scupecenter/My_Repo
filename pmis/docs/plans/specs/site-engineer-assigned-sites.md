# Site Engineer sees only the sites assigned through the Daily Plan

Status: spec, nothing built. Needs a yes on the items listed under "Needs a yes" before the database part is coded.

## Goal
A Site Engineer sees only the sites assigned to them in the Daily Plan. For those sites they can read, follow, and add task data (enter and update). They cannot open any other site, its tasks, snags, issues or documents. The Plan assignment also registers their name in Work, so the task shows them as the holder.

## What exists today (checked in code)
- Site read is gated per region: `sites.service.ts` `get` and `siteRow` call `requireRegions('sites','view')`; `access.service.ts` `regions()` calls `wf_actor_regions` (the regions of the actor's assignments). The tables sites, task_instances, snags, issues, document_slots and about a dozen more carry the row-level policy `app_region_check(region_id)` (migration 0003, `_rls_apply`). There is no exception for an assignee. A region-scoped Site Engineer therefore sees every site of the region.
- The Daily Plan already stores who is assigned: `daily_plan_rows.assignee_user_id` (migration 0826), one row per plan (region, date) and site, with `removed` and `origin`. Writes go through the door `dp_save_row`. No new table is needed for the assignment.
- Task holders come from the Responsibility Matrix per region and task (matrix_cells, matrix_cell_assignees) and are resolved by `wf_eligible` and `wf_is_eligible`. There is no per-site holder today. `task_level_actors` records who acted, it is not an assignment.

## Design (reuse, no new table)
1. Setting `ui.features` section `site_scope` (off by default, EN/AR, Settings > Screens): `enabled`, `role_codes` (the roles the rule applies to, empty list = none), `window_days_back` (default 1: a site stays visible for that many days after its plan date), `window_days_ahead` (default 7).
2. Definer function `app_assigned_site(p_site uuid) boolean`: true when the actor has a `daily_plan_rows` row for the site with `assignee_user_id = actor`, `removed = false`, and the plan date inside the window. Also `app_site_scoped() boolean`: true when the setting is on and every active assignment of the actor that gives site access is a role in `role_codes` (a person who also holds a wider role, or a System Admin, is never narrowed).
3. Row-level read policy on the site-bound tables becomes `app_region_check(region_id) AND (NOT app_site_scoped() OR app_assigned_site(site_id))`. Write policies get the same extra condition. The API needs no change to its region logic: the narrowed rows simply do not come back, and a detail read of another site answers 404 (not 403, so existence is not shown).
4. Work: `wf_eligible` (L1 only) also lists the plan assignee of the task's site, so the task shows in their Work and My Tasks, and "who holds this" shows their name. This is evaluated live from the Plan row, so removing the assignment removes the access and the holding at once, and nothing is copied.
5. UI: the site list, map, search, dashboards and counters already read through the API, so they narrow by themselves. Add one line on the Daily Plan screen and the site list: "You see the sites assigned to you in the Daily Plan." when the rule applies. Daily Plan itself: the engineer reads only their own rows.
6. Tests: an engineer with two assigned sites and one other site in the region sees two; direct links to the third answer 404; a task of an assigned site is enterable; an unassigned engineer sees none; a PM and a System Admin are unchanged; the setting off changes nothing.

## Needs a yes (exact list, nothing built until then)
- Row-level security: change the policies `rls_select`, `rls_insert`, `rls_update`, `rls_delete` on sites, task_instances, snags, issues, document_slots, baseline_entries, rf_design_records, acquisition_candidates, procurement_records, gecol_records, hlc_records, permit_records, warehouse_site_qty, quality_inspections, readiness_handover, as_built_records (the list of `_rls_apply` in 0003; the final list is re-read at build time). Behaviour is unchanged while the setting is off.
- New SECURITY DEFINER functions `app_assigned_site(uuid)` and `app_site_scoped()` (owner pmis_definer, PUBLIC revoked). EXECUTE to the app role is needed because the policies run as the caller.
- Change to `wf_eligible`: the plan assignee counts as an L1 holder of the tasks of their assigned site. This widens who may act, so it is a permission change.
- No new table, column, grant on a table, or permission string.

## Not covered
Other roles. Visibility of the Plan for sites of other engineers in the same region (the engineer sees only their rows). Contractor users.

## Risks
The policies run on every read of those tables. The function must be cheap: one indexed lookup on `daily_plan_rows (assignee_user_id)` (add the index in the same migration if missing) and it short-circuits when the setting is off.
