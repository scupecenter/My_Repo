# Warehouse quality inspection on receipt (a)

Contract 0.15.3430, migration 3430 (mirror db/sql/3430_wh_receipt_inspection.sql, same number and name). Stacked on (d) #1960. Nothing was run locally. CI is the gate.

## What it does
- Setting `warehouse.inspection` (OFF by default): enabled, inspect_retro (a retro receipt is not asked for inspection unless on), reject_reasons (suggested list). Changed only through `admin_set_wh_inspection` (System Admin, reason, step-up, If-Match, audited). Settings > Columns > Warehouse card.
- Every line of a posted receipt is pending until inspected (derived, nothing written at posting).
- `wh_line_inspections` (new table): one row per inspection of a line: accepted and rejected quantity, reason, note, rejected serials. Several inspections add up; the total can never pass the line quantity.
- Quarantine semantics. A rejected quantity is held like a Faulty return: out of on_hand and available, into the quarantine, and it leaves through the existing quarantine exits (repaired, written off, returned to the supplier). While the setting is ON a line not yet inspected is held out of the available stock. With the setting OFF nothing is held for pending lines (a rejection already made stays). `wh_stock_levels` is patched in place for central stock (single-line anchor, checked; site stock is unchanged).
- Serials follow the rejection: the rejected serials of the line take the status Returned (quarantined), so the quarantine exits move them on. A line with serials needs as many serials as the rejected quantity; a retro receipt may name fewer or none.
- Web: Warehouse > Inspection (queue by status, inspect a line, name rejected serials). EN + AR.
- API: GET/PUT /warehouse/inbound/inspection-settings, GET /warehouse/inbound/inspections, POST /warehouse/inbound/inspections/{line_id}.

## New for approval
- New table `wh_line_inspections` (closed definer door, select by the visibility of the receipt line).
- Setting key `warehouse.inspection`. Functions: wh_inspection_cfg/state, admin_set_wh_inspection, wh_inspection_queue, admin_wh_inspect_line, wh_insp_rejected, wh_insp_pending (the last two are internal, no grant to pmis_app). Patched in place: wh_stock_levels (EXECUTE to pmis_app, same convention as admin_set_*).
- No new permission key: inspecting needs the item master right of the Warehouse (warehouse_items edit).
