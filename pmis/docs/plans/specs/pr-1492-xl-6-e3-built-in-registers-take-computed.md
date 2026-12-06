# XL-6 e3: built-in registers take computed columns through Settings (coverage + audit finding)

Spec note for PR #1492, extracted from the diff against its base branch (`feat/calc-columns-e1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: XL-6 e3: built-in registers take computed columns through Settings (coverage + audit finding)
- Base branch: `feat/calc-columns-e1`
- Size: 5 files changed, 56 insertions(+), 2 deletions(-)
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
- Settings > Register columns: a computed column on a built-in register (XL-6 e3) (`apps/web/src/pages/registerColumns.test.tsx`)
- opens the same screen for a built-in register and adds a computed column over its date fields (`apps/web/src/pages/registerColumns.test.tsx`)
- keeps the seeded fields of a built-in register locked in the dialog (`apps/web/src/pages/registerColumns.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/mocks/handlers.registerColumns.ts`
Tests:
- `apps/web/src/pages/registerColumns.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-calc-columns-builtin.md`
