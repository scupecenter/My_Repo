# Extra 6: merge duplicate sites (Telecom Site Delivery Workspace)

Settings > Data > Imports > "Merge duplicate sites" (System Admin only). Migration 0821, contract 0.15.803. Merging duplicate companies is with the K items, not here.

- The user picks the Site ID that stays and the duplicate. `GET /settings/site-merge/preview` is read only: rows that move per table, what stays on the duplicate, and the conflicts.
- `POST /settings/site-merge` (reason, audited as `site_merge` with the counts) moves the records in one transaction, then hides the duplicate: `sites.is_active = false`, `merged_into_site_id`, `merged_at`, `merged_by`. Nothing is deleted; the row, its Site ID and its history keep resolving.
- Moves (`site_id` set to the site that stays): register_records and the mirrors procurement_records, permit_records, quality_inspections, issues, snags, change_requests, meeting_actions, warehouse_serials, acquisition_candidates, and the one-row-per-site tables rf_design_records, gecol_records, hlc_records, readiness_handover, as_built_records (only when the site that stays has none).
- Stays on the hidden duplicate: tasks, gates, document slots, snapshots, baselines. The audit log is append-only and is never rewritten.
- Refused (422 `merge_refused`): same site, different regions (the composite site and region keys), the site that stays is hidden, the duplicate is already hidden or merged, a one-row table that both sites have, acquisition candidates with the same number.
- Rights: no user permission changes. The functions are definer functions; the definer gets column-level `UPDATE (site_id)` on the moved tables only.
- Links: records keep their register links (they point at record ids, not at sites).

Not covered on purpose: moving tasks, gates and documents (they carry progress, dates and one-per-site keys, so a silent move could overwrite work; they stay on the hidden duplicate and are listed in the preview); merging sites across regions; an undo (the audit entry lists the counts, the duplicate is only hidden); import/export template (an action, not a list). No AI features.
