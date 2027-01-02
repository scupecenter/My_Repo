# Warehouse field note: the new site document dialog, task and snag links, and the RMA order/region prefill (WH-10 slice)

Contract 0.15.1592, migration 1592. Builds on the warehouse register (0019/0026), the order link of 0181/0320, the Related records panel of 0324, the RMA supplier party and prefill of 1517 (WH-11), and the entity-relations read.

## Scope check against the WH-10 assignment
- **Field note order picker (optional task/snag link via entity-relations, prefilled unit + last qty, doc type from task type, site from nearest site)**: this slice. Warehouse > Movements gets a New document dialog for the site documents (TE/CW delivery and return notes); the order picker is the 0181/0320 picker, the task and snag links are new optional register fields of the warehouse register, the picked item's unit and last quantity come from one new read, the document type is suggested from the linked task, and the site can be filled from the nearest-site helper.
- **RMA supplier pre-fill from order or region vendor**: this slice. `GET /warehouse/rma/prefill` also returns the supplier of the order named on the item's latest warehouse document and the WL vendor of the region of the item's latest site movement; the form fills empty fields in the order last RMA, order, region vendor (1517's prefill is the pattern).
- **No new table, no grants**: kept. The links are register fields (the 0181 pattern); the reads run under the existing warehouse view right; the document itself is the existing `POST /warehouse/movements` and waits for the normal approval, L2 approves in the register. The rest of WH-10 (store concept, per-store stock, preferred supplier, reservations, pick list, vendor line) is another agent's slice.

## The register fields (migration 1592)
- `task_id` (sort 80) and `snag_id` (sort 82) on the `warehouse` register, section Links, text type, optional, `ON CONFLICT DO NOTHING` — the exact pattern of 0181's `procurement_order_id`. `reg_clean_data` accepts them because the fields exist.
- They are data links, not the workflow link: `register_records.task_id` (0019) stays rule-set only, because approving the document would then complete the task. A document can name a task it does not belong to in the workflow sense.
- Entity-relations: the task anchor and the snag anchor also match warehouse records whose data names them, so both sides show the link in the Related records panel (computed on read, nothing stored).

## Validation of a new document
`POST /warehouse/movements` accepts optional `task_id` and `snag_id` (UUIDs). A named task or snag must exist (`unknown_task`, `unknown_snag`) and belong to the document's site (`task_other_site`, `snag_other_site`) — the 0320 `order_other_site` pattern. Both are whitelisted into the record data with the other optional fields.

## The last-line read
`GET /warehouse/movements/last-line?item_id=...&record_type=...&site_id=...` (warehouse view, the caller's regions): the unit of the item and its quantity on the latest not-cancelled document, optionally of one record type and one site. `record_type` and `site_id` optional, `item_id` required (404 unknown item, 422 bad type or id). The prefill of a line: the quantity fills only an empty field, the unit is displayed beside it.

## The web dialog
Warehouse > Movements > New document (the warehouse create right):
- Type (TE/CW x delivery/return), site (with the nearest-site button of the Field page pattern), order (the order picker, optional), task and snag (optional pickers of the site; approved, skipped and retired tasks are left out), reason (the five return-note reasons when the type is a return note), document date (today), remark, and the lines (item, quantity, unit).
- Suggestions the person can change: the linked task suggests the type (CW stream -> CW document, a dismantle task -> return note, else delivery note) only while the type was not touched; the picked item fetches its last line and fills an empty quantity. Nothing is a permission: the server checks everything again.
- Saving posts the document as pending; it appears in the Movements list and waits for the normal approval. EN and AR parity; every icon button has a tip and an aria-label.

## The RMA prefill
`GET /warehouse/rma/prefill` gains `order_supplier`, `order_supplier_party_id` (the external party of the procurement order named on the item's latest warehouse document that has one) and `region_vendor` (the `warehouse_region_vendors.wl_vendor` of the region of the item's latest site movement, D58). Plain reads under the warehouse view right, mirroring 1517's accepted prefill: the party directory is already the picker of every warehouse viewer. The form fills only empty fields, in the order last RMA, order, region vendor; a party the person picks by hand now always sets the supplier text (an explicit choice beats a suggestion).

## Out of scope
The store concept and its stock, reservations, pick list and vendor line (the other WH-10 slice); a warehouse-side new-document form for PL/OPEN/ADJ (site documents only); printing the DN/RN from the dialog (the CW forms of 0712 already generate from the register record).
