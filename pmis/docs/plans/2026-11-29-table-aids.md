# Table aids (TA-1 to TA-8)

Status (checked against main 2026-12-09): 1 of 2 points executed, 1 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- Rollout to the raw-table screens: the stacked batch PRs (#883 batch 1 through #1386 batch 17 and #1520 batches 18 to 37) are all still open; 122 files on main still contain a raw table element, and the 11 listed not-on-chooser screens still need one-by-one assessment.

Web only, no migration, no contract change. One shared mechanism: `TableKit` (prefs per user and per table in the browser, `ColumnMenu`, `HeaderRow`) and its wrapper `StandardTable` (toolbar, header row, rows). Every aid is added to that mechanism, so a table gets it by using the wrapper.

## TA-1 Column chooser in every data table
- `ColumnMenu`: search a column, All, None (pinned columns stay), count of shown columns, drag a column row to reorder (arrow buttons remain for the keyboard), width, density, reset to default. Stored per user and per table (`useTablePrefs`); pinned columns cannot be hidden or moved; hiding a column never changes a field, a permission or the Master export.
- Tables that still render a raw `<table>` move onto `StandardTable` in batches; the count is tracked in the PR bodies (done / remaining of the data tables). Layout tables and settings forms are not data tables and stay as they are.

### TA-1 rollout list (every similar place)
- Already on the shared chooser (`ColumnMenu` through `useTablePrefs`): TableKit screens (Approvals, Daily Plan, My Work, Register, Site, Sites, Site snags, library Archive, Audit, System and Field-changes logs, `LogTable`), `StandardTable` screens, and the Mail delivery log (this PR).
- Raw `<table>` screens move to `StandardTable` in the stacked FR-12 PRs (#883 batch 1 up to #1386 batch 17 and #1520 batches 18 to 37, whose coverage manifest lists each file). Checked against main at this head: 121 files contain `<table`; #1520 leaves 33 of them raw (4 are lib, mock or HTML-string files, not screens).
- Not on any chooser and not in the #1520 manifest (11 screens, to be assessed one by one): `components/ChangePreview`, `components/CustomFactorsSettings`, `pages/Capacity` (week matrix), `pages/CompanyPage` (key-value list), `pages/FinanceHub` (budget table), `pages/IntakeReview`, `pages/WarehouseFlow`, `pages/settings/AccessReview`, `pages/settings/ApprovalLevels`, `pages/settings/Imports` (match test result), `pages/settings/ViewLog`.
- Stays as it is, with the reason in the #1520 manifest: WideTable, SiteMasterGrid, RegisterRiskMatrix, TaskRow, RegisterFieldTypes, RegisterViews, the Dashboard counters and risk grid, RegisterBatch, Warehouse region vendors, Reconciliation run outcome, DocumentsGrid (already on TableKit).

## Not included
Any permission, visibility or export logic. The later aids (TA-2 to TA-8) are separate PRs.

## Done (verified 2026-12-09)

- TA-1 column chooser mechanism: apps/web/src/components/TableKit.tsx (column menu inside), apps/web/src/components/StandardTable.tsx, per-user per-table prefs via useTablePrefs (used in 16 files); pinned columns cannot be hidden or moved and hiding never changes a field, a permission or the export.
