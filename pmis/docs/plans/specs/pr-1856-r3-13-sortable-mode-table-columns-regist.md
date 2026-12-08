# R3-13: sortable mode (table columns, register columns, list values)

Spec note for PR #1856, extracted from the diff against its base branch (`build/r3-13-dnd-layer`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R3-13: sortable mode (table columns, register columns, list values)
- Base branch: `build/r3-13-dnd-layer`
- Size: 11 files changed, 200 insertions(+), 51 deletions(-)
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
- regcols.drag

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- HeaderRow column order (R3-13) (`apps/web/src/components/TableKit.test.tsx`)
- drops a column on another to reorder, never moves a pinned one, and Alt + arrow moves one place (`apps/web/src/components/TableKit.test.tsx`)
- R3-13 sortable mode (`apps/web/src/components/dnd/Sortable.test.tsx`)
- reports from and to when an item is dropped on another, with the insertion line while over (`apps/web/src/components/dnd/Sortable.test.tsx`)
- a disabled item is neither picked up nor a place to drop (`apps/web/src/components/dnd/Sortable.test.tsx`)
- Alt + arrow moves one place at once, and stops at the ends (`apps/web/src/components/dnd/Sortable.test.tsx`)
- a horizontal list follows the reading direction (`apps/web/src/components/dnd/Sortable.test.tsx`)
- Settings, lists: drag a value to another place (R3-13) (`apps/web/src/pages/settings/Lists.panels.test.tsx`)
- dropping a value on another writes the new positions, with a reason, and Alt + arrow on the grip does the same (`apps/web/src/pages/settings/Lists.panels.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/TableKit.tsx`
- `apps/web/src/components/dnd/Dnd.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/RegisterColumns.tsx`
Tests:
- `apps/web/src/components/TableKit.test.tsx`
- `apps/web/src/components/dnd/Sortable.test.tsx`
- `apps/web/src/pages/registerColumns.test.tsx`
- `apps/web/src/pages/settings/Lists.panels.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-sortable-drag.md`
