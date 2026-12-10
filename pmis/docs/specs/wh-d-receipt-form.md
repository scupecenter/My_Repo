# Warehouse receipt form (d)

Contract 0.15.3381. No migration. Stacked on P4 (#1958). Nothing was run locally. CI is the gate.

- Web: Warehouse > Receive now has a form for one receipt: Doc No. and date, Shipment No., Invoice No., BOL / AWB No., ship date, parent shipment, retro mark, and lines (item code or variant, quantity, pallet No., pallet type, carton / pack No., serials).
- Only the item and the quantity are needed. An unknown code or a bad quantity is told before saving. Everything else is optional.
- It calls `POST /warehouse/movements` (record type `pl`). The call now takes the optional `shipment_no`, `invoice_no`, `bol_awb_no`, `ship_date`, `parent_receipt_id` and `is_retro`, passed to the same database function the import uses. Rights, region, rules and audit are unchanged.
- The receipt is saved in entry state and goes through submit and approval like any warehouse document.
- No new table, permission key or grant.
