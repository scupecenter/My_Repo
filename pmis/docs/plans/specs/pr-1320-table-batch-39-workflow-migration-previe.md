# Table batch 39: workflow migration preview and log on StandardTable

Spec note for PR #1320, extracted from the diff against its base branch (`feat/table-batch-38`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 39: workflow migration preview and log on StandardTable
- Base branch: `feat/table-batch-38`
- Size: 6 files changed, 84 insertions(+), 16 deletions(-)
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
- wfe.site
- wfe.kept
- wfe.moved
- wfe.added
- wfe.retired
- wfe.from_version
- wfe.to_version
- common.reason
- wfe.reverted
- wfe.revert

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 39 uses StandardTable (`apps/web/src/pages/tableBatch39.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/WorkflowStructure.tsx`
Tests:
- `apps/web/src/pages/tableBatch39.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-39.md`
