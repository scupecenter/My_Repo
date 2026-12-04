# Table batch 34: Workflow Studio task columns on StandardTable

Spec note for PR #1315, extracted from the diff against its base branch (`feat/table-batch-33`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 34: Workflow Studio task columns on StandardTable
- Base branch: `feat/table-batch-33`
- Size: 8 files changed, 78 insertions(+), 41 deletions(-)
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
- studio.columns.col
- studio.columns.name
- studio.columns.protected
- studio.columns.added
- studio.columns.type
- studio.columns.list
- studio.columns.no_list
- studio.columns.menus
- studio.columns.no_menus
- studio.columns.state
- studio.columns.active
- studio.columns.inactive
- studio.columns.table_aria

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 34 uses StandardTable (`apps/web/src/pages/tableBatch34.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
Tests:
- `apps/web/src/pages/studioColumns.test.tsx`
- `apps/web/src/pages/tableBatch34.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-34.md`
