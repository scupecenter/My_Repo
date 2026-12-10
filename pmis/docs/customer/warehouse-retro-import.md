# Receive shipments from a file

Open Warehouse, then "Receive from file". Paste or upload a CSV, one row per receipt line.

Columns: doc_no, doc_date, shipment_no, invoice_no, bol_awb_no, ship_date, parent_shipment_no, item_code, qty, serials (separated by ;), pack_no, pallet_no, pallet_type.

- item_code can be the primary code or a variant code.
- Only the item and the quantity are needed. Other missing data does not stop a row.
- Rows with the same doc_no (or the same shipment_no and invoice_no) make one receipt. A part of a split shipment names its parent in parent_shipment_no.
- Press Check first: nothing is created and each problem is listed. Then press Import.
- Receipts are marked as retro (shipment from before the system).

Variants: open an item to edit it. The Variants panel lists the other codes written for it. Add one, or hide one that is wrong.
