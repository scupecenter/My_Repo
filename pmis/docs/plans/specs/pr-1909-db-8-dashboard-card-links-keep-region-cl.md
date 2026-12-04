# DB-8: dashboard card links keep region/cluster/phase filters (parts 1-3, draft)

Spec note for PR #1909, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DB-8: dashboard card links keep region/cluster/phase filters (parts 1-3, draft)
- Base branch: `main`
- Size: 39 files changed, 532 insertions(+), 124 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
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
- en (4): region_chip, open_sites, finance_open_advances, finance_open_invoices
- ar (4): region_chip, open_sites, finance_open_advances, finance_open_invoices

## Tests added
- region_id narrows the site-based counts to the sites of that region, and rejects a bad one (0.15.2002) (`apps/api/test/contractor-performance.test.ts`)
- Approvals region chip (`apps/web/src/pages/approvalsRegion.test.tsx`)
- filters the inbox to the region of the link and the chip removes the filter (`apps/web/src/pages/approvalsRegion.test.tsx`)
- no region in the link, no chip (`apps/web/src/pages/approvalsRegion.test.tsx`)
- a dashboard link carries the region: the report is asked for it and the chip removes it (0.15.2002) (`apps/web/src/pages/contractorPerformance.test.tsx`)
- dashboard card links keep the dashboard filters (`apps/web/src/pages/dashboardLinks.test.tsx`)
- adds region, cluster and phase to a register link (`apps/web/src/pages/dashboardLinks.test.tsx`)
- opens the sites of one phase, or of no phase, or of the quick filter phases (`apps/web/src/pages/dashboardLinks.test.tsx`)
- the warehouse link opens the movements tab with the region as the filter tree (`apps/web/src/pages/dashboardLinks.test.tsx`)
- the approvals and ranking links keep only the region (`apps/web/src/pages/dashboardLinks.test.tsx`)
- Warehouse dashboard link (DB item 8) (`apps/web/src/pages/warehouse.test.tsx`)
- a card link opens the movements tab with the dashboard region as the filter tree (`apps/web/src/pages/warehouse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/contractors/contractor-performance.service.ts`
- `apps/api/src/contractors/contractors.controller.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/web/src/api/registers.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.views.ts`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/ContractorPerformance.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardFinance.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardLinks.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/contractor-performance.test.ts`
- `apps/api/test/registers.test.ts`
- `apps/web/src/pages/approvalsRegion.test.tsx`
- `apps/web/src/pages/contractorPerformance.test.tsx`
- `apps/web/src/pages/dashboardLinks.test.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
Docs:
- `docs/archive/db8-card-links.md`
- `docs/changelog-fragments/2026-11-29-dashboard-card-links.md`
- `docs/changelog-fragments/2026-12-02-dashboard-card-links-pages.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-card-links.md`
