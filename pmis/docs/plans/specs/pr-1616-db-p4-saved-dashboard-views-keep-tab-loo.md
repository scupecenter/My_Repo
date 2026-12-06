# DB-P4: saved Dashboard views keep tab, look, card order and hidden cards

Spec note for PR #1616, extracted from the diff against its base branch (`dbp3-tv-mode`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DB-P4: saved Dashboard views keep tab, look, card order and hidden cards
- Base branch: `dbp3-tv-mode`
- Size: 6 files changed, 77 insertions(+), 6 deletions(-)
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
- saved dashboard view keys (DB-P4) (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- keeps the card order and hidden cards of the tab, as copies (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- reads a saved layout only when it is two lists of codes (`apps/web/src/pages/dashboardViewLayout.test.ts`)
- the tab and the look of a view are checked before use (`apps/web/src/pages/dashboardViewLayout.test.ts`)

## Files
Code:
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardLayout.ts`
Tests:
- `apps/web/src/pages/dashboardViewLayout.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-01-dashboard-saved-view-look.md`
- `docs/reference/relations-map.md`
- `docs/spec/dashboard-saved-view-look.md`
