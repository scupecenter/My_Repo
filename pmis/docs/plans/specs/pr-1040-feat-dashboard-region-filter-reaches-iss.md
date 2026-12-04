# feat(dashboard): region filter reaches issues trend, S-curve, region health (DB-B2)

Spec note for PR #1040, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(dashboard): region filter reaches issues trend, S-curve, region health (DB-B2)
- Base branch: `main`
- Size: 12 files changed, 129 insertions(+), 78 deletions(-)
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
- the dashboard region filter narrows the card to that region (DB-B2) (`apps/web/src/pages/regionHealth.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/dashboard/issues-trend.controller.ts`
- `apps/web/src/api/dashboard.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/pages/Dashboard.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/issues-trend.test.ts`
- `apps/web/src/pages/regionHealth.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-filter-follow.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-filter-follow.md`
