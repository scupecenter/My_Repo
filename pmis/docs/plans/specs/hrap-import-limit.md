# Historical-reapply import limit

Status (checked against main 2026-12-09): 2 of 3 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- The `ops.limits` write path is not confirmed beyond the test's own database.

`apps/api/test/historical-reapply.test.ts` starts more than ten imports in a minute, so its `beforeAll` sets `rate.import_per_minute` to 0 (0913, S-3). It only patched the process cache with `applyLimits`; the OpsLimitsService refresh (on start, every 30 seconds, after a save) replaces that cache with the stored `ops.limits` setting, so the default of 10 came back mid-file on a slow shared runner and uploads began answering 429 (seen on #1900, #1664, #1580, #1525, #1619).

Fix: the same `beforeAll` also writes `rate.import_per_minute: 0` into the `ops.limits` settings row of the file's own database (TEST_DATABASE_URL_HRAP, dedicated to this file), so every refresh keeps the limit off. No product code, no other test, no setting of a real environment changes.

## Done (verified 2026-12-09)

- `apps/api/test/historical-reapply.test.ts` `beforeAll` sets `rate.import_per_minute` to 0 — verified on main (historical-reapply.test, `applyLimits`).
