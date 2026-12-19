# Table batch 22: DLP version history on StandardTable

Spec note for PR #1303, extracted from the diff against its base branch (`feat/table-batch-21`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 22: DLP version history on StandardTable
- Base branch: `feat/table-batch-21`
- Size: 6 files changed, 42 insertions(+), 4 deletions(-)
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
- rules.col_version
- rules.current
- rules.effective_from
- common.reason

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 22 uses StandardTable (`apps/web/src/pages/tableBatch22.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
Tests:
- `apps/web/src/pages/tableBatch22.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-22.md`
