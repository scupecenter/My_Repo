# feat(dashboard): Compare with on finance and ops cards, ref_date of GET /dashboard/ops (DB-P10b step 3)

Spec note for PR #1717, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): Compare with on finance and ops cards, ref_date of GET /dashboard/ops (DB-P10b step 3)
- Base branch: `main`
- Size: 15 files changed, 262 insertions(+), 42 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- asOfSql (DB-P10b step 3) (`apps/api/test/dashboard-ops-asof.test.ts`)
- is today when there is no date, a bad date or a day that is not in the past (`apps/api/test/dashboard-ops-asof.test.ts`)
- rebuilds for a past day (`apps/api/test/dashboard-ops-asof.test.ts`)
- Compare with on the finance and operations cards (DB-P10b) (`apps/web/src/pages/dashboardComparePlacesOps.test.tsx`)
- reads and shows nothing extra while the option is off (`apps/web/src/pages/dashboardComparePlacesOps.test.tsx`)
- asks for the earlier day once and shows the change on the invoice, warehouse and change request totals (`apps/web/src/pages/dashboardComparePlacesOps.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/dashboard/dashboard-ops.service.ts`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardFinance.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/dashboard-ops-asof.test.ts`
- `apps/web/src/pages/dashboardComparePlacesOps.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-dash-compare-ops-asof.md`
- `docs/customer/dash-compare-finance-ops.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-compare-all-places.md`
