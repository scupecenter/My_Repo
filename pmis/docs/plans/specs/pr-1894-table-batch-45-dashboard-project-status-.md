# Table batch 45: dashboard project-status detail on StandardTable

Spec note for PR #1894, extracted from the diff against its base branch (`feat/table-batch-44`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 45: dashboard project-status detail on StandardTable
- Base branch: `feat/table-batch-44`
- Size: 7 files changed, 66 insertions(+), 62 deletions(-)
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
- table batch 44 and 45 use StandardTable (`apps/web/src/pages/tableBatch44.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/dashboardPsTable.tsx`
Tests:
- `apps/web/src/pages/tableBatch44.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-table-batch-45.md`
