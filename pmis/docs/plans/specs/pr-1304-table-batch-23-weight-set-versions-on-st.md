# Table batch 23: weight set versions on StandardTable

Spec note for PR #1304, extracted from the diff against its base branch (`feat/table-batch-22`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 23: weight set versions on StandardTable
- Base branch: `feat/table-batch-22`
- Size: 6 files changed, 45 insertions(+), 55 deletions(-)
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
- rules.current

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 23 uses StandardTable (`apps/web/src/pages/tableBatch23.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/pages/settings/WeightSets.tsx`
Tests:
- `apps/web/src/pages/tableBatch23.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-23.md`
