# I1: invoice-receipt (3-way) match shown in the invoice form

Status: draft. Contract 0.15.3290. API and web only: no migration, no table, no stored flag.

## What the approver sees
Inside the invoice record (Invoices register, existing form), a panel with: ordered value, received value, invoiced before (the other invoices of the same order, not Cancelled), this invoice, and a verdict:
- `over_billed`: ordered-and-received check fails: (before + this) is above the received value by more than `finance_hub.match_tolerance_pct` (default 5). Shows how much.
- `under_billed`: received is above the total billed beyond the tolerance (informational).
- `matched`, `no_order` (the invoice names no order), `no_baseline` (the order has no Contract Quantities lines), `received_not_visible`, `not_visible`.
Mode is `warn` (the panel only shows). It is `block` only when `finance_hub.block_payment` is on (existing switch, OFF by default; refuses saving Paid). No new refusal is added here (I2 owns the tolerance rule and block mode).

## Reuse, no duplicate
The figures come from the same reader as the Finance hub controls (GR-7): `FinanceControlsService.figures()`, which `match()` now wraps. Order from `contract_boq` lines, received from posted warehouse receipts (`pl`, `open`), invoiced from the invoices register (latest versions). The invoice names its order through the existing `procurement_record_id` (0185/0430).

## Access
Each part follows the register view of its own screen: no invoices view gives `not_visible`; no warehouse view gives `received_not_visible` and no received figure; no contract_boq view gives no order value. Nothing is filled from another source. No permission changes.

## Order key, shipments and aliases
The match key is the procurement order and the primary item code (variants are aliases of the primary item). When receipts carry shipment parents and children (Pkg E), child receipts roll up to their parent shipment and the order total is unchanged, so the match stays on the order. Invoices carry an amount, not item lines (gap G7), so the match is by value; per-line matching waits for invoice item lines.

## Tests
Web: `components/InvoiceMatchPanel.test.tsx`, sign-in endpoint list. The API figures were refactored, not changed (`match()` filters flagged orders as before). Not run in the builder environment: API code (no installed dependencies).
