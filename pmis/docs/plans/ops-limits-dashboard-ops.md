# Plan: ops dashboard materials top-10 sizes as operational limits
1. Migration 4014 patches `ops_limits_catalogue()` in place (idempotent, audit row), db/sql and prisma mirror byte-identical.
2. `ops-limits.ts` gains the two defaults (the numbers the code wrote); `dashboard-ops.service.ts` reads them through `opsLimit(...)`.
3. Settings > Security > Limits lists them through the existing catalogue UI; i18n en/ar and the MSW catalogue row.
4. Static contract entries (openapi.yaml changelog + enum, schema.d.ts), catalogue test in `ops-limits.test.ts`, HANDOVER row, fragment. CI runs web tests and tsc.
