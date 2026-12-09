# Extra 6: merge duplicate sites (Sham PMIS)

Status (checked against main 2026-12-09): 8 of 8 points executed, 0 open.

Settings > Data > Imports > "Merge duplicate sites" (System Admin only). Migration 0823, contract 0.15.823. Merging duplicate companies is with the K items, not here.

- The user picks the Site ID that stays and the duplicate. `GET /settings/site-merge/preview` is read only: rows that move per table, what stays on the duplicate, the rows both sites hold (clashes) and the conflicts.
- `POST /settings/site-merge` (reason, optional `resolutions`, audited as `site_merge` with the counts and the clashes) moves the records in one transaction, then hides the duplicate: `sites.is_active = false`, `merged_into_site_id`, `merged_at`, `merged_by`. Nothing is deleted; the row, its Site ID and its history keep resolving.
- Moves (`site_id` set to the site that stays): register_records and the mirrors procurement_records, permit_records, quality_inspections, issues, snags, change_requests, meeting_actions, warehouse_serials, acquisition_candidates, document_slots, and the one-row-per-site tables rf_design_records, utility_records, hlc_records, readiness_handover, as_built_records (only when the site that stays has none).
- Tasks (task_instances) and baseline entries move too. A task definition (or baseline milestone) that both sites hold is a clash. The default winner is the row with progress (a state past entry, an actual or submitted date, or entered values; for a baseline, a baseline date). When both rows have progress nobody is picked silently: the preview says `choice_needed`, the merge is refused, and the admin picks per row in the UI: the row with progress, keep the site that stays, use the duplicate, or the most recently changed (tasks only).
- The losing row is never deleted. A losing duplicate row stays on the hidden site. When the duplicate wins, the two rows swap sites in one statement (the unique keys `(site_id, task_def_id)` and `(version_id, site_id, milestone_code)` are re-created as DEFERRABLE, same name and columns), so the losing row of the site that stays goes to the hidden duplicate. Rows tied to a task (document slots, snags) follow that task.
- Gate state is derived from the tasks and recomputes; site snapshots (history of the duplicate), scope exceptions and document overrides stay on the hidden duplicate and are listed in the preview.
- Refused (422 `merge_refused`): same site, different regions, different workflow versions, the site that stays is hidden, the duplicate is already hidden or merged, a one-row table that both sites have, acquisition candidates with the same number, a clash that needs a choice.
- Rights: no user permission changes. The functions are definer functions; the definer gets column-level `UPDATE (site_id)` on the moved tables only. The audit log stays append-only.
- Links: records keep their register links (they point at record ids, not at sites).

Not covered on purpose: merging sites across regions or workflow versions; an undo (the duplicate is only hidden and the audit entry holds the counts and the clashes); import/export template (an action, not a list); snapshots, scope exceptions and document overrides (history and exceptions of the duplicate itself, kept as they were). No AI features.

## Done (verified 2026-12-09)

migration 0823_merge_sites; /settings/site-merge routes in contract; merged_into_site_id and merge_refused in db; pages/settings/SiteMerge.tsx + siteMerge.ts + test
