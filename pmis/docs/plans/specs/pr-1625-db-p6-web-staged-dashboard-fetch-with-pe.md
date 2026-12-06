# DB-P6 web: staged dashboard fetch with per-card skeletons

Spec note for PR #1625, extracted from the diff against its base branch (`dbp6-lazy-parts`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DB-P6 web: staged dashboard fetch with per-card skeletons
- Base branch: `dbp6-lazy-parts`
- Size: 9 files changed, 149 insertions(+), 15 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- ${locale}: dashboard loads in two steps and every card ends with its data (`apps/web/e2e/dash-staged.spec.ts`)
- Dashboard, staged fetch (DB-P6) (`apps/web/src/pages/dashboardStaged.test.tsx`)
- ${locale}: headline first, the SLA card is a skeleton until the second request answers (`apps/web/src/pages/dashboardStaged.test.tsx`)
- falls back to the full payload when the parts request fails; every card then shows its data (`apps/web/src/pages/dashboardStaged.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/DashboardSkeleton.tsx`
Tests:
- `apps/web/e2e/dash-staged.spec.ts`
- `apps/web/src/pages/dashboard.test.tsx`
- `apps/web/src/pages/dashboardStaged.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-staged-fetch.md`
