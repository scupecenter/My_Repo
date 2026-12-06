# V-1: one definition of the data views and the saved-view layout keys (front end only)

Spec note for PR #1522, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: V-1: one definition of the data views and the saved-view layout keys (front end only)
- Base branch: `main`
- Size: 6 files changed, 169 insertions(+), 74 deletions(-)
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
- viewKinds: the one definition of the data views (V-1) (`apps/web/src/components/viewKinds.test.tsx`)
- gives one name, hint and icon per kind, keeps the order and test ids given (`apps/web/src/components/viewKinds.test.tsx`)
- lets a screen replace the hint where the meaning differs (the timeline of Sites reads the site dates) (`apps/web/src/components/viewKinds.test.tsx`)
- speaks Arabic through the same keys (`apps/web/src/components/viewKinds.test.tsx`)
- defines the saved layout keys once: the layout and the options of each layout (`apps/web/src/components/viewKinds.test.tsx`)
- saves only the options of the layout that is on, and the list as empty (`apps/web/src/components/viewKinds.test.tsx`)
- applies a saved view as the full set of layout params, empty where the view has none (`apps/web/src/components/viewKinds.test.tsx`)
- keeps the Site Master menu views as list or wide (`apps/web/src/components/viewKinds.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/viewKinds.tsx`
- `apps/web/src/pages/Register.tsx`
- `apps/web/src/pages/Sites.tsx`
Tests:
- `apps/web/src/components/viewKinds.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-v1-view-kinds.md`
