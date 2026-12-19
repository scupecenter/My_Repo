# Table batch 38: structure by template (templates, proposals, items) on StandardTable

Spec note for PR #1319, extracted from the diff against its base branch (`feat/table-batch-37`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 38: structure by template (templates, proposals, items) on StandardTable
- Base branch: `feat/table-batch-37`
- Size: 6 files changed, 110 insertions(+), 53 deletions(-)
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
- struct.col_template
- struct.col_register
- struct.col_version
- struct.col_state
- struct.pending_n
- struct.none_pending
- struct.col_actions
- struct.download
- struct.upload
- struct.view
- struct.col_status
- struct.blocked_n
- struct.col_by
- struct.col_at
- struct.col_items
- struct.review
- struct.col_code
- struct.col_change
- struct.col_diff
- struct.col_effect
- struct.blocked

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 38 uses StandardTable (`apps/web/src/pages/tableBatch38.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/StructureByTemplate.tsx`
Tests:
- `apps/web/src/pages/tableBatch38.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-38.md`
