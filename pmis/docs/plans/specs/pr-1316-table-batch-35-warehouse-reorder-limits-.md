# Table batch 35: warehouse reorder limits and supplier returns on StandardTable

Spec note for PR #1316, extracted from the diff against its base branch (`feat/table-batch-34`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 35: warehouse reorder limits and supplier returns on StandardTable
- Base branch: `feat/table-batch-34`
- Size: 6 files changed, 89 insertions(+), 29 deletions(-)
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
- table batch 35 uses StandardTable (`apps/web/src/pages/tableBatch35.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/WarehouseLogistics.tsx`
Tests:
- `apps/web/src/pages/tableBatch35.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-35.md`
