# Warehouse field note: new site document, task and snag links, RMA order/region prefill

Contract 0.15.1592, migration 1592. Warehouse > Movements > New document; Warehouse > RMA > New.

## How it works
1. Warehouse > Movements has a New document button (the warehouse create right). The dialog drafts a delivery or return note of a site: type, site, the lines (item and quantity, the unit beside it), and the optional order, task, snag, reason (return notes), date and remark.
2. The dialog helps but never decides: the site can be filled with the nearest one to you; the linked task suggests the document type (a CW task takes the CW document, a dismantle task a return note) until you pick a type yourself; a picked item shows its unit and fills an empty quantity with its last quantity on a document of that type and site. The server checks the links: a task or snag must exist and belong to the document's site.
3. Saving posts the document as pending. It waits for the normal approval and L2 approves it in the register, like every warehouse document. The task and the snag show the document in their Related records panel, and the document shows them.
4. Warehouse > RMA > New fills an empty supplier in the order: the last return of the item, then the supplier of the order named on the item's latest warehouse document, then the WL vendor of the region of the item's latest site movement. Picking a supplier party by hand always sets the supplier text.

## Audit and rights
No new right and no new table. The document needs the warehouse create right and the approval it always needed; the new links are optional fields of the warehouse register. The prefill reads run under the warehouse view right of the caller and its regions; nothing is written by a prefill.

## Not in this slice
The store concept of WH-10 (per-store stock, preferred supplier, reservations, pick list, vendor line) is separate work. The dialog covers site documents (delivery and return notes); receipts and adjustments keep their existing paths.
