# Table batch 24: stream columns on StandardTable

Spec note for PR #1305, extracted from the diff against its base branch (`feat/table-batch-23`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 24: stream columns on StandardTable
- Base branch: `feat/table-batch-23`
- Size: 6 files changed, 41 insertions(+), 21 deletions(-)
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
- studio.columns.type
- studio.columns.list
- studio.columns.state
- regcols.active
- regcols.inactive

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 24 uses StandardTable (`apps/web/src/pages/tableBatch24.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/StreamColumns.tsx`
Tests:
- `apps/web/src/pages/tableBatch24.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-24.md`
