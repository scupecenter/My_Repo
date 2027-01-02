# Gantt stage editing (N-057, second part)

The Gantt of a site lets the viewer propose a new planned date for **every open stage** and propose a **link between two stages**; both land only through Change Control approval. Migration 1740, contract 0.15.1740.

## Propose a date for any stage (built)

- 0839 covered only stages with an active milestone task. 1740 generalizes the resolver: `gd_stage_task(site, stage code)` picks the last active task of the stage that carries a planned date and is still open (not N/A, skipped or approved); a milestone task still wins when the stage has one, so every proposal written under 0839 resolves to the same task. `site_propose_date` and `gd_apply_date` switch to it — paths, payloads, rights and approval levels are unchanged, and the validation code `unknown_milestone` keeps its name.
- On the Gantt the drag handle (the diamond on the planned date) appears on every open stage with a planned date, and the proposal form's stage list offers the same stages.
- Duration bars (N-007) gain edge handles while the stage is open: the **right edge** proposes the stage's own date, the **left edge** proposes the previous stage's date (a stage's bar starts at the previous stage's date). Both feed the same proposal form and the same `POST /sites/{id}/date-proposals` door.

## Draw dependencies (DESIGN — needs the owner's yes: new table)

A "Link stages" mode on the Gantt draws a dependency from one stage to a later stage of the same site. Because `task_predecessors` is workflow-DEFINITION level (shared by every site), a per-site link needs its own store:

- New table `site_stage_links` (site_id, from_code, to_code, created_by/at), RLS like sites, KEEP in `data_reset_plan`.
- Drawing a link enters a Change Control draft: `change_type` 'Baseline Re-plan', `field_item` `site.stage_link.<from>.<to>`, approved by the same levels; `p4a_feed_change` applies it (insert/delete in `site_stage_links`) at the final approval, audited.
- NOT in scope of the first draft: the workflow engine reading site links for unlock (the engine locks successors by pipeline order today; enforcing drawn links there is a separate, riskier change).

## Security

No new permission key, role or screen right in the date part; the link part adds one table with sites-style RLS and no new permission key. Dates and links move only at the final approval of the Change Control record.
