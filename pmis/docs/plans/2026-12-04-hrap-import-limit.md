Keep the historical-reapply test's import rate limit off across the ops-limits refresh (store the 0 in the test database, not only the process cache). Test only.

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

## Done (verified 2026-12-09)

- Historical-reapply test keeps the import rate limit off across the ops-limits refresh (0 stored in the test database): api/test/historical-reapply.test.ts (ops.limits insert, applyLimits, resetLimits)
