# Warehouse inbound chain P4: bulk retro import, variants editor

Contract 0.15.3380. No migration (the 3380 range is unused). Stacked on P2 + P3 (branch feat/wh-p2-packing-pallets). Nothing was run locally. CI is the gate.

## Why
Most receipts are from before the system. Entering them one by one is not workable, and their data is often incomplete. The import is a main path, not an exception.

## What it does
- `POST /warehouse/inbound/import`: rows (one row is one receipt line) with doc_no, doc_date, shipment_no, invoice_no, bol_awb_no, ship_date, parent_shipment_no, item_code, qty, serials, pack_no, pallet_no, pallet_type.
- Rows are grouped by doc_no, else by shipment_no plus invoice_no. A parent is created before its parts. A part names its parent by parent_shipment_no (in the same file or an existing receipt).
- Each receipt is created through `wh_create_movement`, the same call as `POST /warehouse/movements`, so its create right, region and rules apply. Receipts are marked `is_retro`.
- item_code is the primary code or a variant code (`wh_item_find`). Only an unknown item or a bad quantity stops a receipt. Missing shipment, pack, pallet or serial data never blocks.
- Each receipt runs in its own savepoint: a wrong receipt is reported and skipped, the others go in. `dry_run` creates nothing.
- Web: Warehouse tab "Receive from file": paste or upload a CSV, Check, then Import. Results per receipt. EN + AR.
- Web: the item edit dialog has a Variants panel (list, add, hide) on `GET/PUT /warehouse/items/:id/variants`.

## Not in this PR
- No new table, permission key, grant or role. No change to security settings.
- There is no manual single-receipt form in the web today (receipts are made by the API). The import screen is the entry path for packs, pallets and serials. A manual form can follow.
