# REN-1d: saved views of the Site list keep board layout and swimlane (draft)

Spec note for PR #1656, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: REN-1d: saved views of the Site list keep board layout and swimlane (draft)
- Base branch: `main`
- Size: 4 files changed, 47 insertions(+), 3 deletions(-)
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
- REN-1d saved view of the Site board (`apps/web/src/pages/sitesBoardSavedView.test.tsx`)
- saves layout=board with the region swimlane and brings it back (`apps/web/src/pages/sitesBoardSavedView.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Sites.tsx`
Tests:
- `apps/web/src/pages/sitesBoardSavedView.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-sites-board-saved-view.md`
