# R2-2: Baseline and variance

## Purpose and reuse

Dashboard comparison of one approval-time baseline against actual milestone dates, per region or contractor. Reuses the approved baseline version, task dates, project working-day calendar, dashboard access helpers and Settings > Dashboard layout. Does not replace the existing named plan-freeze tool or change the site pipeline.

## Complete behavior

- Off by default, including old global and personal layouts. A shown row in Settings > Dashboard explicitly enables the card for a tab. Existing cards keep their defaults.
- Version picker lists only approved/superseded versions relevant to sites in the caller's current dashboard scope. Latest visible version is selected initially. A selected version never falls back to dates from other versions.
- Approval captures a fixed set of site/milestone baseline dates. Later edits and supersession do not rewrite it. Older versions receive an honestly labeled legacy capture; the system cannot reconstruct their approval-time dates.
- Actual milestone dates are read from approved, applicable tasks as of the selected reference date. A future actual date is still open at that reference date.
- Per milestone: units, achieved, achieved on time, open overdue, average achieved variance and worst open overdue. Working days use the project calendar. Negative achieved variance means early. On time means variance at most zero.
- Clicking an overdue count shows exactly those sites, 50 per page, with baseline date, overdue working days and a link to the existing site detail page. Changing group/version clears drill-down.
- Filters: dashboard tab, region, project phase and reference date. Both totals and drill-down apply the same dashboard region scope. Explicit hidden-region version selection returns 404, not private metadata.
- English and Arabic labels, RTL-compatible layout, loading, read error with retry, missing baseline and empty results are distinct states.

## Scope limits

No baseline editing, approval UI, notifications, exports, deployment or changes to existing roles/permissions. Snapshot dates live in a new region-scoped table, not on the unscoped version metadata table. Application access is SELECT/INSERT only; direct inserts and all edits are refused by the snapshot guard. The capture trigger runs with caller rights, never as a privileged definer. Reset classifies snapshots with sites and deletes them before baseline versions. Grants on the new table: SELECT/INSERT to pmis_app and SELECT/DELETE to pmis_reset_owner. No existing table grant changes.

## Verification

Pure arithmetic tests, UI interactions/default-off/translation tests, API integration tests for snapshot immutability, versions, region isolation, date semantics, validation, grouping and pagination. Database integration requires CI. Full web typecheck must finish successfully in CI; local runs exceed the available memory/time budget.
