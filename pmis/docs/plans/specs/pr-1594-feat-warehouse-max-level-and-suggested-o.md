# feat(warehouse): max level and suggested order qty (WH-10 part 1)

Spec note for PR #1594, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(warehouse): max level and suggested order qty (WH-10 part 1)
- Base branch: `main`
- Size: 14 files changed, 189 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1518_wh_reorder_max_level.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (2): rl_max, rl_max_hint
- ar (2): rl_max, rl_max_hint

## Tests added
- Reorder maximum level (1518) (`apps/api/test/warehouse-logistics.test.ts`)
- sets a maximum, refuses one under the level, and the list suggests maximum minus available (`apps/api/test/warehouse-logistics.test.ts`)
- with a maximum level the suggested order quantity is the maximum minus the available stock (1518) (`apps/web/src/pages/warehouseLogistics.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1518_wh_reorder_max_level/migration.sql`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseLogistics.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.warehouse.ts`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `contracts/openapi.yaml`
- `db/sql/1518_wh_reorder_max_level.sql`
Tests:
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-reorder-max-level.md`
- `docs/spec/warehouse-reorder-max.md`
