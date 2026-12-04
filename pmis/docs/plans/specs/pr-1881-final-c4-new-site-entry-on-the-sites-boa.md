# FINAL-C4: New site entry on the sites board

Spec note for PR #1881, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-C4: New site entry on the sites board
- Base branch: `main`
- Size: 5 files changed, 31 insertions(+)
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
- the sites board offers New site (the existing creation page) only to a caller who may create sites, and no add-card (`apps/web/src/pages/kanbanBoards.test.tsx`)
- a caller without the create right sees no New site on the sites board (`apps/web/src/pages/kanbanBoards.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/Sites.tsx`
Tests:
- `apps/web/src/pages/kanbanBoards.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-sites-board-new-site.md`
