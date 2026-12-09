# feat(warehouse): truncated flags on the capped RMA, supplier and demand lists (0.15.2773)

Spec note for PR #2639, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(warehouse): truncated flags on the capped RMA, supplier and demand lists (0.15.2773)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouse.ts`
- `apps/web/src/api/warehouseLogistics.ts`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
## Tests
- `apps/api/test/warehouse-gate-log.test.ts`
- `apps/api/test/warehouse-logistics.test.ts`
- `apps/web/src/pages/warehouse.test.tsx`
- `apps/web/src/pages/warehouseLogistics.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-wh-list-truncated.md`
