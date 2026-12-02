# Warehouse quality inspection on receipt (a)

Contract 0.15.3430, migration 3430 (mirror db/sql/3430_wh_receipt_inspection.sql, same number and name). Stacked on (d) #1960. Nothing was run locally. CI is the gate.

## What it does
- Setting `warehouse.inspection` (OFF by default): enabled, inspect_retro (a retro receipt is not asked for inspection unless on), reject_reasons (suggested list). Changed only through `admin_set_wh_inspection` (System Admin, reason, step-up, If-Match, audited). Settings > Columns > Warehouse card.
- Every line of a posted receipt is pending until inspected. This is derived: nothing is written when a receipt posts and the stock rules are NOT changed.
- `wh_line_inspections` (new table): one row per inspection of a line: accepted and rejected quantity, reason, note, link to the adjustment. Several inspections add up; the total can never pass the line quantity.
- A rejected quantity makes a draft negative ADJ through `wh_create_movement` (same rights, rules, submit and approval, audit as any adjustment). The inspection posts nothing itself.
- Web: Warehouse > Inspection (queue by status, inspect a line). EN + AR.
- API: GET/PUT /warehouse/inbound/inspection-settings, GET /warehouse/inbound/inspections, POST /warehouse/inbound/inspections/{line_id}.

## Limits, stated plainly
- Serials of a rejected quantity are not moved by the inspection (the ADJ carries the quantity only). A serial level reject is left to the quarantine exit flow.
- Accepted stock stays in the stock from the receipt; there is no hold of pending lines out of the available stock. That would change the stock function and is not part of this PR.

## New for approval
- New table `wh_line_inspections` (closed definer door, select by the visibility of the receipt line).
- Setting key `warehouse.inspection`. Functions: wh_inspection_cfg/state, admin_set_wh_inspection, wh_inspection_queue, admin_wh_inspect_line (EXECUTE to pmis_app, same convention as admin_set_*).
- No new permission key: inspecting needs the item master right of the Warehouse (warehouse_items edit).
