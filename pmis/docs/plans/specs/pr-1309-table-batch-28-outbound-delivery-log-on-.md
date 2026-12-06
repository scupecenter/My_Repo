# Table batch 28: outbound delivery log on StandardTable

Spec note for PR #1309, extracted from the diff against its base branch (`feat/table-batch-27`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table batch 28: outbound delivery log on StandardTable
- Base branch: `feat/table-batch-27`
- Size: 5 files changed, 40 insertions(+), 23 deletions(-)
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
- outbound.log_when
- outbound.log_dest
- outbound.log_event
- outbound.log_status

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- table batch 28 uses StandardTable (`apps/web/src/pages/tableBatch28.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
Tests:
- `apps/web/src/pages/tableBatch28.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-table-batch-28.md`
