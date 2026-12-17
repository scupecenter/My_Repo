# fix(web): show a loading skeleton, not a blank page, while the session and menu load

Spec note for PR #1342, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(web): show a loading skeleton, not a blank page, while the session and menu load
- Base branch: `main`
- Size: 4 files changed, 33 insertions(+), 3 deletions(-)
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
- loading gates show the skeleton (`apps/web/src/pages/loadingGates.test.tsx`)
- the session gate renders the loading skeleton while the session is read (`apps/web/src/pages/loadingGates.test.tsx`)
- the menu group page renders the loading skeleton while the menu layout is read (`apps/web/src/pages/loadingGates.test.tsx`)

## Files
Code:
- `apps/web/src/App.tsx`
- `apps/web/src/pages/MenuGroup.tsx`
Tests:
- `apps/web/src/pages/loadingGates.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-loading-skeleton-gate.md`
