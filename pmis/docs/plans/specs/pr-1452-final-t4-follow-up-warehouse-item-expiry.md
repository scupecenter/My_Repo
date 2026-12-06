# FINAL-T4 follow-up: warehouse item expiry in the alerts strip (1375)

Spec note for PR #1452, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-T4 follow-up: warehouse item expiry in the alerts strip (1375)
- Base branch: `main`
- Size: 9 files changed, 127 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, contracts, db
- Migration: 1375_dash_strip_warehouse_expiry.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- alerts strip: warehouse item expiry (`apps/api/test/dash-strip-warehouse-expiry.test.ts`)
- counts an expired and a soon-expiring active item, ignores an inactive item and one with no date, and shows a caller without the Warehouse view nothing (`apps/api/test/dash-strip-warehouse-expiry.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1375_dash_strip_warehouse_expiry/migration.sql`
- `apps/api/src/dashboard/dashboard-alerts-strip.service.ts`
- `contracts/openapi.yaml`
- `db/sql/1375_dash_strip_warehouse_expiry.sql`
Tests:
- `apps/api/test/dash-strip-warehouse-expiry.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-dash-strip-warehouse-expiry.md`
- `docs/reference/relations-map.md`
