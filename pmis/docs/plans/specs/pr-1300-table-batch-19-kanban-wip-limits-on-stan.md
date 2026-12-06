# Table batch 19: Kanban WIP limits on StandardTable

Spec note for PR #1300, extracted from the diff against its base branch (`feat/table-batch-18`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 19: Kanban WIP limits on StandardTable
- Base branch: `feat/table-batch-18`
- Size: 9 files changed, 45 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- board.wip_column
- board.wip_limit_label
- board.wip_none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 19 uses StandardTable (`apps/web/src/pages/tableBatch19.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/KanbanWip.tsx`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/tableBatch19.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-19.md`
