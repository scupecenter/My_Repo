# UX-4: the grid cell editor and the bulk dialog follow the show-if rule

Spec note for PR #1896, extracted from the diff against its base branch (`feat/ux4-show-if`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-4: the grid cell editor and the bulk dialog follow the show-if rule
- Base branch: `feat/ux4-show-if`
- Size: 9 files changed, 115 insertions(+), 5 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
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
- en (1): bulk_set_left_out
- ar (1): bulk_set_left_out

## Tests added
- the grid cell editor and the bulk dialog follow the show-if rule (UX-4) (`apps/web/src/pages/showIfGrid.test.tsx`)
- a cell whose rule hides it on that row is not edited inline; with no rule it is (`apps/web/src/pages/showIfGrid.test.tsx`)
- the bulk dialog leaves out a column its rule hides on a selected record and says so (`apps/web/src/pages/showIfGrid.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/BulkSetFieldDialog.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/src/pages/showIfGrid.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-showif-grid-bulk.md`
