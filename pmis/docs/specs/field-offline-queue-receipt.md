# Field offline queue kind 2: receiving against a purchase order (item 5)

Series spec: `field-offline-queue-equipment.md` (kind 1), which names the generic queue registry of main (WH-5) and the rules every kind keeps. This kind adds no migration: the `ui.features.field_pwa.queue_kinds` validator of migration 1991 accepts any lowercase snake_case name, so `po_receipt` only joins the list of names the settings screen offers.

- Setting: `queue_kinds` gains the offered name `po_receipt` (default empty = off). Settings > Screens > Field mode, checkbox with a hover hint, EN/AR. No migration, no table, no permission.
- Receiving tab appears in Field mode only when `po_receipt` is enabled. The person types or scans the order number and an optional packing list number, then scans or types each item code against the copy of the warehouse item master kept on this device (`scanTarget`, exact code first, the manufacturer code as an alias) and gives the quantity.
- The tab enqueues `{ kind: 'po_receipt', groupId: order number, label: order number, payload: { po, doc_no?, lines: [{ item_id, code, name, qty }] } }`; `lib/fieldReceipt.ts` registers the sender.
- The sender posts one packing list (`POST /warehouse/movements`, record type `pl`, `txn_status` Received) with `procurement_order_id` = the order number, `doc_date` = the day the person pressed the button, the lines (`item_id`, `qty`) and the action id as Idempotency-Key. The document waits for the normal warehouse approval like any other; the server checks the person's rights again and answers 4xx with its words, which the queue shows for attention and never overwrites.
- Receipts of one order are sent in order and stop together when one needs attention; a refusal of one order never blocks another.
- The device copy holds the item master only (`GET /warehouse/items`, active items); the order itself is not resolved offline, the number is stored as pressed and the server decides.

Known limit: the in-memory Idempotency-Key of the API (24 h, per process) is forgotten on a restart, so a replay after a lost answer could post a second packing list. The database idempotency of queued POST routes is item A.6 of the same list (approved, gated on its key table); when it lands, this sender needs no change.
