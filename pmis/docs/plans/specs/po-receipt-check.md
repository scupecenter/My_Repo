# Spec: Goods receipt vs order check (WH-2, migration 1484, contract 0.15.1484)

## Goal
A goods receipt (PL / OPEN) that names a Procurement order shows ordered, received and open quantities per line, warns on over-receipt, and the order shows a derived, read-only received status. Unit, name and expected quantity prefill from the order line.

## Verified first
The link half already exists (migration 180): the receipt names the order, PR/PO/contractor are derived read-only, the order picker and the receipts-per-order reader are in the database. What did not exist: order lines — procurement records were header-only, so no ordered quantity per item existed anywhere. This change adds them.

## Design
- Order lines: a register_fields row `('procurement', 'order_lines')` (field_type `text`; the framework's CHECK allows no lines type and is not touched). The value is a JSON array string in `data.order_lines`, at most 40 lines; each line `{item_code, qty, unit?, name?}`, extra keys allowed and ignored (a later unit cost joins additively). Written only through `proc_save_order_lines(entity, lines, version, reason)` (SECURITY DEFINER: procurement edit right, If-Match, reason, validated item codes against `warehouse_items`, qty above zero, audited), and only while the order is in entry — an approved order is never rewritten (migration 180 principle). Readers treat malformed JSON as empty; no blocking trigger is added.
- `proc_order_line_status(order)` (SECURITY INVOKER, row-level security applies, like `proc_order_receipts`): per order line the ordered quantity, the received quantity (posted receipt movement lines of the receipts that name the order, matched by item code), the pending quantity (receipts waiting for approval) and the open quantity; plus the derived status `not_received | partially_received | received | over_received`. Read-only; `order_status` on the order is never written by this change.
- Setting `warehouse.po_receipt_check` {enabled}, off by default, guarded like the other switches (`admin_save_po_receipt_check`; `po_receipt_check_json` for reads). `GET /warehouse/po-receipt-check-settings` serves the switch to any signed-in user. Settings > Registers > Receipt check (EN/AR).
- Receipt side (while the switch is on): the receipt entry that names an order shows the order's lines with ordered / received / open, prefills a new receipt line with the item, its unit and name and the expected (open) quantity, and warns — does not block — when a receipt line would take the received total over the ordered quantity; the person confirms and the reason on the document covers it.
- Order side: the procurement record shows the same line status and the derived received status (read-only).

## Not in this change
- No write to `order_status` (derived display only), no blocking of over-receipt (a warning only), no per-lot or per-serial split, no change to migration 180's order link rules.

## Tests
Web vitest and eslint locally; the SQL and API are not run locally (no database). CI is the first run.
