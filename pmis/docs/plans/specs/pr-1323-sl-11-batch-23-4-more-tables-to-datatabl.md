# SL-11 batch 23: 4 more tables to DataTable (64 to 60)

Spec note for PR #1323, extracted from the diff against its base branch (`feat/sl11-tables-22`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-11 batch 23: 4 more tables to DataTable (64 to 60)
- Base branch: `feat/sl11-tables-22`
- Size: 8 files changed, 62 insertions(+), 81 deletions(-)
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
- itemcols.title
- itemcols.empty
- itemcols.code
- itemcols.name
- itemcols.name_ar
- itemcols.name_en
- itemcols.inline_need_name
- itemcols.type
- itemcols.state
- regcols.active
- regcols.inactive
- itemcols.up
- itemcols.move
- itemcols.down
- itemcols.hide
- itemcols.show
- rules.col_version
- rules.current
- rules.effective_from
- common.reason

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/DataTable.tsx`
- `apps/web/src/components/RegisterGrid.tsx`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/pages/settings/ItemColumns.tsx`
- `apps/web/src/pages/settings/Rules.tsx`
Tests:
- `apps/web/src/lib/tableMetric.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-03-sl11-batch-23.md`
