# Behaviour tests for the merged security fixes #147-#149 and #164

Status: built in this PR (no migration; contract line 0.15.4637 only). Spec kept for the decisions.

## Agreed requirements
Parent assignment 2026-12-03: add real behaviour tests for the security fixes that were merged without tests: #147 (import batches list counts only the page, migration 0114), #148 (imp_batch_counts keeps the region rule of import_batch_rows), #149 (0115: region-scoped imp_batch_counts on servers that ran 0114 first), #164 (0128: a stop work in force is never lifted by a historical gate override; definer-only markers). #130 is a CI security workflow (gitleaks/grype config), not application behaviour: not testable here.

## What was built
- `apps/api/test/import-batch-counts-region.test.ts` (#147/#148/#149, migrations 0114/0115): a GECOL Power upload with two new rows in one region, plus one row cloned into another region by direct SQL. The caller of the region sees `counts.create` = 2, a System Admin sees 3, a paged list with limit 1 still carries the full counts of the page's rows, a team scoped to the other region does not see the batch at all, and `imp_batch_counts` of an unknown batch id is NULL (the row rule `region_id IS NULL OR app_region_check(region_id)`; the status of a batch is computed from all of its rows). Advisory lock 770101 serializes the suite against the other templates-import suites on the shared database.
- `apps/api/test/historical-gates-dates.test.ts`, case (h) (#164, migration 0128): a site with a stop work in force on PTW - TE before the historical load. G3 (PTW - CW condition) still opens on its evidence; G5 stays blocked with a `stop_work` reason and no `historical_gate_open` override is written (hgd_settle_site skips it); TE Completion stays locked. After the stop work is lifted the next catch-up opens G5 on the same evidence (D2). A new stop work on the already-opened gate blocks it again while the override stands (gate_eval never clears a stop_work reason), and lifting it returns the gate to open. Same dedicated database (TEST_DATABASE_URL_HGD) as the rest of the file.

## Notes
- Tests only: no migration, no contract, table, grant, role or permission change.
- The forged-marker part of #164 was already covered by case (g) of the same file.
