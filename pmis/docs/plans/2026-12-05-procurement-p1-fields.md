# Procurement P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, procurement). The register cannot record money, the supplier, a delivery expectation or the order document. Migration 4134, mirror `db/sql/4134_procurement_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Money** (section Order): `pr_value`, `currency` (list LYD/USD/EUR), `vat_amount`, `payment_terms`.
- **Supplier as a link**: `supplier_party` (text) + `register_links` row to `contractors` (company, labels `contractor_name`/`contract_ref`, same_site false, enforce false). The `team_id` (external team) stays as it is.
- **Delivery expectation**: `expected_delivery_date` (date, not "actual" — a future date is the point).
- **Document**: `po_file` (file) for the PR/PO.
- **`order_status` becomes `list:OrderStatus`**: was a `list` with NULL options (free text); now `list_code` on catalogue `OrderStatus`, seeded **pending** and **open** (`allow_other`) so recorded wording keeps saving until the owner fixes the values in Settings (Q95). Seeds: Draft, Submitted, Approved, Ordered, Delivered, Closed, Cancelled.

Out of scope: uniqueness checks on `pr_no`/`po_wo_no` (a validation change, not a field).
