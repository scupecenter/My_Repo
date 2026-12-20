# Table batch 30: custom registers and issue task map on StandardTable

Spec note for PR #1311, extracted from the diff against its base branch (`feat/table-batch-29`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 30: custom registers and issue task map on StandardTable
- Base branch: `feat/table-batch-29`
- Size: 9 files changed
- Class: UI only: touches apps/web, plus docs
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
- issueMap.col_task
- issueMap.col_stage
- issueMap.col_category
- issueMap.col_reason
- issueMap.col_actions
- issueMap.not_classified
- issueMap.edit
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
- `apps/web/src/components/rawTablesBaseline.json`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/IssueTaskMap.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
Tests:
- `apps/web/src/pages/tableBatch30.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-30.md`
- `docs/plans/2026-11-30-table-batch-30.md`
- `docs/plans/2026-12-04-pr-1311-table-batch-30-custom-registers-and-issu.md`
- `docs/plans/specs/pr-1311-table-batch-30-custom-registers-and-issu.md`
