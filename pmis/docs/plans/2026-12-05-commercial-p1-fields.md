# Invoices, contract BOQ, warranty/DLP and tools & equipment P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3). Migration 4144, mirror `db/sql/4144_commercial_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Invoices**: `currency`, `vat_amount`, `vat_rate` (Amount), `payment_method` (list), `paid_amount`, `approver` (user), `approval_date` (Payment). The `supplier`/`supplier_party_id` duplication stays (a cleanup decision, not a field).
- **Contract BOQ**: `currency`, `effective_date` (Contract), `revision_no`, `line_status` (list_code, new catalogue `BoqLineStatus`, pending and open), `line_total` (number — entered, not derived; a derive rule is not a field), `measured_qty` (Quantity).
- **Warranty/DLP**: `dlp_start_date`, `dlp_end_date` (Period), `claim_amount`, `claim_currency`, `retention_amount`, `retention_release_date`, `reminder_date` (Claim). Deriving `end_date` from start + months is a computation change, out of scope.
- **Tools & equipment**: `purchase_date`, `purchase_price`, `supplier` (Equipment), `location` (Custody), `warranty_expiry`, `certificate_file` (file), `maintenance_history` (Calibration and inspection).
