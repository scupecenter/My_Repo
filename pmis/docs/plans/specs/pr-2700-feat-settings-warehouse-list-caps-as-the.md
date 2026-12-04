# feat(settings): warehouse list caps as the setting warehouse.limits (0.15.2774)

Spec note for PR #2700, written in the verification pass from the diff against its base branch (feat/wh-list-truncated). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(settings): warehouse list caps as the setting warehouse.limits (0.15.2774)
- Base branch: `feat/wh-list-truncated`
- Migration: 4912_warehouse_limits 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/warehouse-limits/warehouse-limits.controller.ts`
- `apps/api/src/warehouse-limits/warehouse-limits.schema.ts`
- `apps/api/src/warehouse-limits/warehouse-limits.service.ts`
- `apps/api/src/warehouse-limits/warehouse-limits.ts`
- `apps/api/src/warehouse/materials-flow.service.ts`
- `apps/api/src/warehouse/warehouse-config.service.ts`
- `apps/api/src/warehouse/warehouse.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/warehouseLimits.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/WarehouseLimitsSettings.test.tsx`
- `apps/web/src/pages/settings/WarehouseLimitsSettings.tsx`
## Tests
- `apps/api/test/warehouse-limits.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/WarehouseLimitsSettings.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-warehouse-limits.md`
