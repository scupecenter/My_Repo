# Earned Value on the site budget lines (0.15.594)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Earned Value on the budget lines of the Finance hub Budget card (#668). A site line also shows progress (the approved share of the milestone-counting tasks of the site, the same rule as the site map), earned value (planned x progress), CPI (earned / actual cost, red below 1.00) and EAC (planned / CPI, red above the planned amount); VAC in the API. Contractor lines have no progress, so they show dashes. Contract 0.15.594. No migration, no new endpoint, no table, no grant, no permission change.

- Progress comes from existing task data (automatic, nothing typed). Computed by the API on read, nothing stored. EAC uses the CPI method (planned / CPI). Contractor lines are excluded because no per-contractor progress exists.
- Covered: Finance hub Budget card (columns, tooltips, EN/AR), the report endpoint, openapi (schema fields, history 0.15.594), schema.d.ts, mock, web test (`financeHub.test.tsx`), relations-map, HANDOVER, plan note.
- Excluded, with reasons: no migration (so no mirror, no reset plan); no new permission (task counts read under the caller's own row security); export, saved views and search read register fields, nothing new there.
- Superseded later: DB-F2 (#1059) moves the progress source to the Project Status weight tree.
