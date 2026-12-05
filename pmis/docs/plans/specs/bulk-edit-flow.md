# Shared bulk-edit flow (decision 4)

`components/BulkEditFlow.tsx` owns the steps and the test ids (`bulk-edit-*`). An adapter gives: the editable fields (with an optional typed editor), `plan(field, value)` (change ids and skipped ids with a reason), `run(field, value, ids, onProgress)` and the texts.

- `SitesBulkEdit.tsx`: adapter over `lib/siteBulkEdit.ts` (plan and runner unchanged).
- `RegisterBulkEdit.tsx`: adapter for registers; replaces `BulkSetFieldDialog.tsx` (removed with its three keys).
- Tests: `siteBulkEdit.test.tsx` (unchanged), `registerActivityBulk.test.tsx` (preview, clear, result).

- Warehouse items: `WarehouseItemsBulkEdit.tsx` adapter; `StandardTable` gets an optional `bulk` slot for the selected rows.
