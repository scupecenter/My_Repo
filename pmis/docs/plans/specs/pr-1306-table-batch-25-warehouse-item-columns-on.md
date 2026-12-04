# Table batch 25: warehouse item columns on StandardTable

Spec note for PR #1306, extracted from the diff against its base branch (`feat/table-batch-24`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 25: warehouse item columns on StandardTable
- Base branch: `feat/table-batch-24`
- Size: 6 files changed, 50 insertions(+), 25 deletions(-)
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
- itemcols.code
- itemcols.name
- itemcols.name_ar
- itemcols.name_en
- itemcols.inline_need_name
- itemcols.type
- itemcols.state
- regcols.active
- regcols.inactive
- itemcols.up
- itemcols.move
- itemcols.down
- itemcols.hide
- itemcols.show
- itemcols.empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 25 uses StandardTable (`apps/web/src/pages/tableBatch25.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
Tests:
- `apps/web/src/pages/tableBatch25.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-25.md`
