# Site Engineer sees only the sites assigned through the Daily Plan

Status: spec. Built so far: the Settings page, the setting and its seed (migration 1477, ui.features patch only), the Daily Plan hint. Not built: the database rule. Needs a yes on the items listed under "Needs a yes" before the database part is coded.

## Goal
A Site Engineer sees only the sites assigned to them in the Daily Plan. For those sites they can read, follow, and add task data (enter and update). They cannot open any other site, its tasks, snags, issues or documents. The Plan assignment also registers their name in Work, so the task shows them as the holder.

## What exists today (checked in code)
- Site read is gated per region: `sites.service.ts` `get` and `siteRow` call `requireRegions('sites','view')`; `access.service.ts` `regions()` calls `wf_actor_regions` (the regions of the actor's assignments). The tables sites, task_instances, snags, issues, document_slots and about a dozen more carry the row-level policy `app_region_check(region_id)` (migration 0003, `_rls_apply`). There is no exception for an assignee. A region-scoped Site Engineer therefore sees every site of the region.
- The Daily Plan already stores who is assigned: `daily_plan_rows.assignee_user_id` (migration 0826), one row per plan (region, date) and site, with `removed` and `origin`. Writes go through the door `dp_save_row`. No new table is needed for the assignment.
- Task holders come from the Responsibility Matrix per region and task (matrix_cells, matrix_cell_assignees) and are resolved by `wf_eligible` and `wf_is_eligible`. There is no per-site holder today. `task_level_actors` records who acted, it is not an assignment.

## Design (reuse, no new table, nothing special-cased for one role)
1. A generic setting, per role: Settings > Screens > Site scope (`ui.features` section `site_scope`, migration 1477). Each role is set to `all` (every site of its regions, today's behaviour) or `assigned` (only the sites assigned to the person in the Daily Plan). Also `window_days_back` (default 1) and `window_days_ahead` (default 7) around the plan date. A role not listed stays `all`. The default configuration sets the two Site Engineer roles (SITE_ENG_CW, SITE_ENG_TE) to `assigned`; any other role is changed in Settings, with a reason and an audit row.
2. Definer function `app_assigned_site(p_site uuid) boolean`: true when the actor has a `daily_plan_rows` row for the site with `assignee_user_id = actor`, `removed = false`, and the plan date inside the window. Definer function `app_site_scoped() boolean`: true when every active assignment of the actor that gives site access is a role set to `assigned` (a person who also holds a role set to `all`, or a System Admin, is never narrowed).
3. Row-level read policy on the site-bound tables becomes `app_region_check(region_id) AND (NOT app_site_scoped() OR app_assigned_site(site_id))`. Write policies get the same condition. The API keeps its region logic: narrowed rows do not come back, and a detail read of another site answers 404 (not 403, so existence is not shown).
4. Work: `wf_eligible` (entry level) also lists the plan assignee of the task's site, so the task shows in their Work and the holder shows their name. It is read live from the Plan row: removing the assignment removes the access and the holding at once, nothing is copied. This applies to any role set to `assigned`.
5. UI: the Settings page (built), and a one-line hint on the Daily Plan: "You see the sites assigned to you in the Daily Plan." for a person whose roles are all set to assigned. The site list, map, search, dashboards and counters read through the API and narrow by themselves.
6. Tests: a person with two assigned sites and one other site in the region sees two; a direct link to the third answers 404; a task of an assigned site can be entered; an unassigned person sees none; a PM and a System Admin are unchanged; a role set back to `all` sees the region again.

## Needs a yes (exact list, nothing built until then)
- Row-level security (applies only to roles set to `assigned`, default the two Site Engineer roles): change the policies `rls_select`, `rls_insert`, `rls_update`, `rls_delete` on sites, task_instances, snags, issues, document_slots, baseline_entries, rf_design_records, acquisition_candidates, procurement_records, gecol_records, hlc_records, permit_records, warehouse_site_qty, quality_inspections, readiness_handover, as_built_records (the list of `_rls_apply` in 0003; the final list is re-read at build time). Roles set to `all` behave exactly as today.
- New SECURITY DEFINER functions `app_assigned_site(uuid)` and `app_site_scoped()` (owner pmis_definer, PUBLIC revoked). EXECUTE to the app role is needed because the policies run as the caller.
- Change to `wf_eligible`: the plan assignee counts as an L1 holder of the tasks of their assigned site. This widens who may act, so it is a permission change.
- No new table, column, grant on a table, or permission string.

## Not covered
Other roles. Visibility of the Plan for sites of other engineers in the same region (the engineer sees only their rows). Contractor users.

## Risks
The policies run on every read of those tables. The function must be cheap: one indexed lookup on `daily_plan_rows (assignee_user_id)` (add the index in the same migration if missing) and it short-circuits when the setting is off.
