# Warehouse pick list (WH-10, contract 0.15.1595)

Design: a read-only list of what to take out for one delivery document (kind issue, or the lines of an adjustment that take stock out).

- API: `GET /warehouse/movements/{id}/pick-list`. Same visibility rules as `GET /warehouse/movements/{id}` (Warehouse view right, region rules). Returns the document number, site, store (from `wh_movements.store_id`, migration 1594) and the lines.
- Order: by the bin text of the item (`warehouse_item_bins`, migration 1491; the lowest bin text of the stores the caller may see), items without a bin last, then by item code. While the setting `warehouse.bins.enabled` is off, `bins` is empty and the order is by item code.
- Web: a Pick list button on delivery documents in Warehouse > Movements opens the list in the table; a Print button uses the browser print. Nothing is saved and no state changes.
- No migration and no grant: it reads existing tables only.
- Not built: a bin per `wh_stores` store. Bins are keyed per item and site (migration 1491), so the bins shown are those of every site the caller may see, each with its site code. A bin per store needs a column on `warehouse_item_bins` and a changed writer (a grant); it is a separate step.

## Bin per store (migration 1602)
Design: table `warehouse_item_store_bins` (item, store, bin text) and writer `warehouse_item_store_bin_save`; the site bin table and its writer are unchanged. The pick list takes the bin of the document's store first (shown with the store code in the place label), then the site bins. The EXECUTE grant on the writer is in a marked GRANT BLOCK of the migration, held from merge. The pick list has a field per line to set the store bin (PUT /warehouse/store-bins/{item_id}/{store_id}, a reason, the bins setting on); it works only once the grant is applied.
