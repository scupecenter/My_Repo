# Table features on Sites, Warehouse and Daily Plan; export selected and copy as table

Spec note for PR #1121, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Table features on Sites, Warehouse and Daily Plan; export selected and copy as table
- Base branch: `main`
- Size: 24 files changed, 462 insertions(+), 42 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1108_table_features.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- ui.table_features_title
- ui.table_features_note
- ui.table_features_cond_format
- ui.table_features_summary_row
- ui.table_features_group_by
- ui.table_features_export_selected
- ui.table_features_copy_table

## Strings added (key names)
- en (20): group_by, group_none, group_by_col, export_selected, copy_table, table_copied_one, table_copied_other, table_copy_failed, select_all, select_row, summary_total_one, summary_total_other, summary, table_features_title, table_features_note, table_features_cond_format, table_features_summary_row, table_features_group_by, table_features_export_selected, table_features_copy_table
- ar (20): group_by, group_none, group_by_col, export_selected, copy_table, table_copied_one, table_copied_other, table_copy_failed, select_all, select_row, summary_total_one, summary_total_other, summary, table_features_title, table_features_note, table_features_cond_format, table_features_summary_row, table_features_group_by, table_features_export_selected, table_features_copy_table

## Tests added
- the table_features section (1108): switches, closed, saved on its own (`apps/api/test/ui-features.test.ts`)
- shows the summary row and groups the rows under their region (`apps/web/src/pages/dailyPlan.test.tsx`)
- saves the table_features switches (`apps/web/src/pages/interfaceSettings.test.tsx`)
- groups, selects, exports and formats the item table through the table features (`apps/web/src/pages/warehouse.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1108_table_features/migration.sql`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/components/TableStandard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/Warehouse.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1108_table_features.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/pages/dailyPlan.test.tsx`
- `apps/web/src/pages/interfaceSettings.test.tsx`
- `apps/web/src/pages/tables.test.tsx`
- `apps/web/src/pages/warehouse.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-table-features.md`
- `docs/customer/tables-and-lists.md`
- `docs/ops/table-features.md`
