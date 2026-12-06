# Table batch 42: export schedules on StandardTable

Spec note for PR #1860, extracted from the diff against its base branch (`feat/table-batch-41`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 42: export schedules on StandardTable
- Base branch: `feat/table-batch-41`
- Size: 6 files changed, 55 insertions(+), 19 deletions(-)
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
- common.edit
- common.remove

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 42 uses StandardTable (`apps/web/src/pages/tableBatch42.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
Tests:
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/tableBatch42.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-table-batch-42.md`
