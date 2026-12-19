# Table batch 30: custom registers and issue task map on StandardTable

Spec note for PR #1311, extracted from the diff against its base branch (`feat/table-batch-29`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 30: custom registers and issue task map on StandardTable
- Base branch: `feat/table-batch-29`
- Size: 13 files changed, 103 insertions(+), 65 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- custreg.col_name
- custreg.col_key
- custreg.col_status
- custreg.s_hidden
- custreg.s_enabled
- custreg.s_draft
- custreg.col_columns
- custreg.col_records
- custreg.col_actions
- custreg.columns
- custreg.rename
- custreg.enable_needs
- custreg.enable
- custreg.hide
- custreg.show
- seq.empty
- seq.empty_hint
- rules.versions_empty
- rules.versions_empty_hint
- rules.publish_version

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 30 uses StandardTable (`apps/web/src/pages/tableBatch30.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/tableBatch30.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-30.md`
