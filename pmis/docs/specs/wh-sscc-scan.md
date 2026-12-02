# Warehouse inbound chain: SSCC pallet labels and scan to receive

Status: built (draft PR), default OFF. Migration 3550, contract 0.15.3550, mirror `db/sql/3550_wh_sscc_scan.sql`. Stacked on the packs and pallets (3250) and the asset QR and scan page (2450).

## Chain
Shipment > Order > Pallet > Carton > Item. A pallet is the distinct pallet number of the packs of a receipt, a carton is the pack number, an item is the receipt line. Nothing is typed twice: `wh_pallets_sync` derives the pallets from the packs. A pallet number that is already a valid 18-digit SSCC keeps it. A parent or part shipment keeps its own pallets; the shipment view of 3250 already rolls the parts up.

## What it does
- Settings > Registers > Warehouse card "Pallet labels and scan to receive" (setting `warehouse.sscc`, OFF by default): the two switches, GS1 company prefix (7 to 10 digits), extension digit, label size (A6, A5, A4, 100 x 150 mm), contents on the label, serial and carton scanning, typing allowed, what a stranger scan does (note or refuse), and whether closing with gaps needs a second step. Changed only by a System Admin with a reason, step-up and audit.
- Print labels from a receipt: every pallet without a code gets one (SSCC: extension digit, company prefix, serial reference, check digit) and one print is counted. A code the supplier already printed can be entered by hand (check digit and uniqueness checked, reason, audit). The label shows the pallet number, the SSCC in groups, a QR with the address of the pallet, the receipt, shipment and BOL/AWB numbers, and the items.
- Receive by scan (mobile first, `/warehouse/receive`, and `/warehouse/pallet/:code` from the QR): scan the pallet, its cartons and its serials against what the packs say; a scan is ok, already scanned or not on this pallet. Close the pallet as received (all expected scanned) or discrepancy (missing and unexpected listed). A retro receipt may carry its own received date.
- Retro entry stays a main path: nothing here needs a scan; a receipt entered after the fact can be closed with its date.

## Rules
- Receiving never posts stock. The receipt keeps its normal approval; scanning only records what arrived (`wh_pallets.status`, `wh_pallet_scans`, audit).
- No new permission key. Writes need the warehouse create grant in the receipt's region (as the gate log, 0851). Reads follow the region read rule.
- Tables `wh_pallets` and `wh_pallet_scans`: row-level security, owner pmis_definer, no write grant to the app role. They are deleted with the warehouse project data (data reset plan and delete order patched in place).
- A scan opens an ordinary page; rights are the normal ones.

## Decisions
- Pallet identity lives on a new table keyed by (receipt, pallet number), not in the packs, so labels survive pack edits and a code is never reused (unique index, sequence).
- SSCC generation needs the company prefix; without it generation is refused with a message, hand entry still works.
- Stranger scans are noted by default (`over_scan` warn) and can be refused.

## Plan
1. Migration, mirror, data reset. 2. API service and controller, contract. 3. Web: settings card, label dialog, receive page, link in the Warehouse. 4. Tests and docs.

## Not run
Migration SQL on Postgres (CI is the first run), API tsc and integration tests, e2e, full web tsc. Printing was checked on screen only, not on paper or a label printer.
