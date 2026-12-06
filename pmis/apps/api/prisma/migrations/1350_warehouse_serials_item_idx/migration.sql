-- 1350_warehouse_serials_item_idx: an index on warehouse_serials.item_id.
--
-- Additive. The column is a foreign key to warehouse_items (0001_init) and had no index, so every lookup of the serials of one item
-- (stock per item, the check before an item is deleted, the "has serials" test in 0026_warehouse) read the whole table.
-- No data, permission, grant or default changes. Safe to run twice.
CREATE INDEX IF NOT EXISTS warehouse_serials_item_id_idx ON warehouse_serials (item_id);
