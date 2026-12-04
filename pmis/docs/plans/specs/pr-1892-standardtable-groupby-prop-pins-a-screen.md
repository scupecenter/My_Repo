# StandardTable: groupBy prop pins a screen grouping, dynamic-column test

Spec note for PR #1892, extracted from the diff against its base branch (`feat/table-batch-43`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: StandardTable: groupBy prop pins a screen grouping, dynamic-column test
- Base branch: `feat/table-batch-43`
- Size: 22 files changed, 299 insertions(+), 78 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts, db
- Migration: 0996_card_mode_defaults.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.edit
- common.remove
- links.from
- links.field
- links.to
- links.state
- regstate.register
- regstate.hidden
- regstate.records
- regstate.enabled
- regstate.enabled_aria
- regstate.locked
- regstate.unlock_aria
- regstate.lock_aria
- regstate.reason
- common.loading
- errors.generic

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- StandardTable pinned group (TA-2) (`apps/web/src/components/standardTableGroup.test.tsx`)
- groupBy pins the grouping: group headers render, the menu is hidden, and a saved choice is ignored (`apps/web/src/components/standardTableGroup.test.tsx`)
- without groupBy the menu stays and the saved choice applies (`apps/web/src/components/standardTableGroup.test.tsx`)
- StandardTable dynamic columns (`apps/web/src/components/standardTableGroup.test.tsx`)
- a column derived from the data appears on rerender and stale saved prefs are ignored (`apps/web/src/components/standardTableGroup.test.tsx`)
- ${file} ${key} (`apps/web/src/pages/tableBatch35.test.ts`)
- table batch 42 uses StandardTable (`apps/web/src/pages/tableBatch42.test.ts`)
- table batch 43 uses StandardTable (`apps/web/src/pages/tableBatch43.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/CardModesEditor.tsx`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/RegisterLinksPanel.tsx`
- `apps/web/src/pages/settings/RegisterStatePanel.tsx`
- `contracts/openapi.yaml`
- `db/sql/0996_card_mode_defaults.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/standardTableGroup.test.tsx`
- `apps/web/src/pages/exportSchedules.test.tsx`
- `apps/web/src/pages/tableBatch35.test.ts`
- `apps/web/src/pages/tableBatch42.test.ts`
- `apps/web/src/pages/tableBatch43.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-standard-table-groupby.md`
- `docs/changelog-fragments/2026-12-02-table-batch-42.md`
- `docs/changelog-fragments/2026-12-02-table-batch-43.md`
