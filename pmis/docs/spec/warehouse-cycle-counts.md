# Warehouse cycle counting (WH-CNT, migration 3520)

Count sheets for the central stock. Off by default. Builds on the locations of migration 3490 and on the adjustment document of the warehouse register (migration 0026).

## Settings
`warehouse.counts.enabled` (Settings > Registers > Cycle counting, System Admin, reason and version required, audited) with two options:
- `freeze`: while a sheet is open, no stock document line (issue, return, receipt or adjustment) can be created for its items. Closing or cancelling the sheet releases them.
- `require_reason`: a line with a variance needs a reason code before the sheet closes.

## Flow
1. Open a sheet. Scope: the items placed in a store (optionally one location and its inner locations), chosen items, or every item with stock. A snapshot of the posted central quantity is stored per line, with the location of the item.
2. Enter counted quantities line by line (scan or type to find an item; phone friendly). Reason code (damaged, lost, found, miscount, other) and a note per line. Items can be added to an open sheet.
3. Close. The variance is the counted quantity minus the posted central quantity at close. The database creates ONE draft adjustment through the existing adjustment document (signed quantities); the usual register approval decides the stock change. The sheet keeps the movement and the register record, shown as a link.
4. Cancel releases the freeze and changes nothing in stock.
Lines that were not counted are left out of the adjustment.

## Data
`warehouse_count_sheets` (doc no CC-nnnnn, store or global, location, status, freeze, adjustment links) and `warehouse_count_lines` (snapshot, counted, book at close, reason code, note, who and when). RLS by region; written only by definer functions; the app role has SELECT only.

## Rights
Entry, close and cancel use the existing warehouse edit right (`reg_require_grant warehouse edit`), never wider. No new permission key. Reads follow the region scope. Every write is audited with a reason.

## Routes
`GET/POST /warehouse/counts`, `GET /warehouse/counts/{id}`, `POST /warehouse/counts/{id}/items`, `PUT /warehouse/counts/{id}/lines`, `POST /warehouse/counts/{id}/close`, `POST /warehouse/counts/{id}/cancel`, `GET/PUT /settings/warehouse-counts`.

## Limits
A document that was already pending when a sheet opened can still post; the close compares with the posted quantity at that moment.
