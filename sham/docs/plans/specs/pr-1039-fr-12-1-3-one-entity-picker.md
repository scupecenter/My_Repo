# FR-12 (1/3): one entity picker

Spec note for PR #1039, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 (1/3): one entity picker
- Base branch: `main`
- Size: 8 files changed, 125 insertions(+), 91 deletions(-)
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
- FR-12 EntitySearch (`apps/web/src/components/EntityPicker.test.tsx`)
- lists hits after 2 characters, hides excluded ones and reports the pick (`apps/web/src/components/EntityPicker.test.tsx`)
- accepts an exclusion rule as a function (`apps/web/src/components/EntityPicker.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/sites.ts`
- `apps/web/src/components/EntityPicker.tsx`
- `apps/web/src/components/RegisterFieldTypes.tsx`
- `apps/web/src/components/RegisterFields.tsx`
Tests:
- `apps/web/src/components/EntityPicker.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-entity-picker-batch1.md`
