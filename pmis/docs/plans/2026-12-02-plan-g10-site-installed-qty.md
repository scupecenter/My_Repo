# Plan: G-10 installed quantity

Status (checked against main 2026-12-09): 2 of 2 points executed, 0 open.

1. Migration 3900: wh_sync_site_installed, wh_sync_all_installed, two trigger functions, two triggers, ownership, one-time fill.
2. Test wh-installed.test.ts: set from the record, follows edits and deletes, keeps required and dispatched, follows link and active flag, bad values ignored, no right for the application role.
Checked in CI: API tests on database 16, mirrors, db-security suite.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Migration 3900: wh_sync_site_installed, wh_sync_all_installed, two trigger functions, two triggers, ownership, one-time fill | apps/api/prisma/migrations/3900_wh_site_installed_qty (later patched by 3991 per its test) |
| 2 | Test wh-installed.test.ts covering set from record, edits and deletes, required and dispatched kept, link and active flag, bad values ignored, no right for the application role | apps/api/test/wh-installed.test.ts (+ wh-installed-flow.test.ts) |
