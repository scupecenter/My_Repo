# Warehouse P1 fields (header level) — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, warehouse). Migration 4139, mirror `db/sql/4139_warehouse_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Header**: `store_location`, `storekeeper` (user), `receiver` (user), `total_value`, `currency` (list LYD/USD/EUR), `delivery_note_file` (file).
- **Supplier** (section Procurement): `supplier_party` (text) + `register_links` row to `contractors` (company, labels `contractor_name`/`contract_ref`, same_site false, enforce false). The procurement link on the header stays as it is.

Structural, out of scope: line items live in `wh_movements`/`wh_movement_lines`, outside `register_fields` — the register field model does not cover them (review section 1.4, item 9).
