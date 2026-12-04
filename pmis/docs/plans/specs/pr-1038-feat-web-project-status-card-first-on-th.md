# feat(web): Project Status card first on the dashboard (DB-C)

Spec note for PR #1038, extracted from the diff against its base branch (`feat/dash-unify`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): Project Status card first on the dashboard (DB-C)
- Base branch: `feat/dash-unify`
- Size: 5 files changed, 24 insertions(+)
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
- Project Status card first (DB-1) (`apps/web/src/pages/dashboardGrid.test.ts`)
- leads a tab that has no saved layout (`apps/web/src/pages/dashboardGrid.test.ts`)
- a saved layout wins and the card can be hidden (`apps/web/src/pages/dashboardGrid.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/dashboardLayout.ts`
Tests:
- `apps/web/src/pages/dashboardGrid.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-dashboard-status-first.md`
- `docs/spec/dashboard-status-first.md`
