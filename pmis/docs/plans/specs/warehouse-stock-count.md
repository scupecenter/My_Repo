# Spec: Warehouse stock count (WH-1, migration 1459, contract 0.15.1459)

## Goal
Count the stock of the warehouse and post the variance as an adjustment, with a reason and the existing approval chain. No new table and no constraint change: the count IS an adjustment document.

## Design
- Setting `warehouse.stock_count` {enabled}, off by default, guarded like the other switches (`admin_save_wh_stock_count`: System Admin, reason, step-up, If-Match, audit; `wh_stock_count_json` for reads). `GET /warehouse/stock-count-settings` serves the switch to any signed-in user. Settings > Registers > Stock count (EN/AR); the warehouse has no Settings tab of its own, so the switch sits with the register/warehouse catalogue settings like the QR labels switch.
- While it is on, the Stock tab of the Warehouse page shows a Stock count button (Tip and aria-label). It opens a sheet: add items by scan (the shared ScanButton) or by the ordinary item search; each line shows the item, its unit and the system quantity (the on-hand of `/warehouse/stock`, the same number the Stock tab shows) and takes the counted quantity.
- On submit, the lines whose counted quantity differs from the system quantity post ONE adjustment movement through the existing `POST /warehouse/movements` (`record_type 'adj'`, `wh_create_movement`): quantity = counted minus system, a reason (required), and a remark that names the count. The document number, the approval chain and the stock update are the existing ones, unchanged. Lines with no difference are dropped; an all-zero count submits nothing.
- Location prefill is not part of this change: the item master has no bin/shelf today (that is the separate later item). The line shows the unit and the system quantity; nothing else is prefilled.
- The result names the adjustment document and its pending status and points to the Movements list (kind adjustment), where the approval follows the existing path.

## Not in this change
- No per-site counts (the warehouse stock and the adjustment are global, as today), no scheduled counts, no count sheets to print, no freeze of movements while counting, no bin/shelf location (later item).

## Tests
Web vitest and eslint locally; the SQL and API are not run locally (no database). CI is the first run.
