# Plan note for PR #1585: REN-1 items 3 and 4: Expiry list, personal saved views, CSV of the view

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.


Extracted from the diff against `main`. It adds no scope. Spec note: `specs/pr-1585-ren-1-items-3-and-4-expiry-list-personal.md`.

## Steps
1. Review the changed code listed in the spec note (4 runtime file(s), 1 test file(s)).
2. Run the typecheck and the tests named in the spec note in CI.
3. Check connections: migration number unique against main and open heads; en and ar keys paired; docs updated in the same PR.
4. Land through the final review only, in stacked order where the base is another branch (`main`).

## Rollback
Revert the PR. The migration 4730_ren_expiry_radar_warehouse.sql is forward-only; a follow-up migration is needed to undo it.

## Status
Draft PR. This note does not merge anything.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Expiry list with personal saved views and CSV of the view (REN-1 items 3 and 4), settings keys radar.list_* | pages/settings/ExpiryList.tsx; radar.list_* keys used in web; apps/api/test/expiry-radar.test.ts |
| 2 | Migration 4730_ren_expiry_radar_warehouse | apps/api/prisma/migrations/4730_ren_expiry_radar_warehouse |
| 3 | EN and AR keys paired; docs in the same PR | radar.list_* keys in i18n; check scripts in CI |
