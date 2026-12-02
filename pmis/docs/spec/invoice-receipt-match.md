# I1: invoice-receipt (3-way) match shown in the invoice form

Status: draft. Contract 0.15.3280. Migration 3280 adds the three derived register fields below; no table, no stored flag.

## What the approver sees
Inside the invoice record (Invoices register, existing form), a panel with: ordered value, received value, invoiced before (the other invoices of the same order, not Cancelled), this invoice, and a verdict:
- `over_billed`: ordered-and-received check fails: (before + this) is above the received value by more than `finance_hub.match_tolerance_pct` (default 5). Shows how much.
- `under_billed`: received is above the total billed beyond the tolerance (informational).
- `matched`, `no_order` (the invoice names no order), `no_baseline` (the order has no Contract Quantities lines), `received_not_visible`, `not_visible`.
Mode is `warn` (the panel only shows). It is `block` only when `finance_hub.block_payment` is on (existing switch, OFF by default; refuses saving Paid). No new refusal is added here (I2 owns the tolerance rule and block mode).

## Derived record fields (migration 3280)
The Invoices record itself carries three derived read-only fields (the 0889 pattern: the API adds them on read, they are never typed and never stored; register validation refuses them with `field_read_only`):
- `receipt_total_qty` / `receipt_total_value`: the posted receipts (PL / OPEN) of the invoice's order, the documents the 0320 order-documents reader (`GET /registers/procurement/{entity_id}/receipts`) lists, narrowed to receipts. The value prices the received lines at the order's Contract Quantities unit prices.
- `match_state`: `matched` / `over_billed` / `under_received`, the order's invoiced total against the received value within `finance_hub.match_tolerance_pct`; the same comparison the panel shows.
A part the caller may not view (warehouse, contract_boq) leaves its field absent; an invoice without an order carries none of them. They render as read-only fields of the existing form, in the new "Receipt match" section.

## Reuse, no duplicate
The figures come from the same reader as the Finance hub controls (GR-7): `FinanceControlsService.figures()`, which `match()` now wraps. Order from `contract_boq` lines, received from posted warehouse receipts (`pl`, `open`), invoiced from the invoices register (latest versions). The invoice names its order through the existing `procurement_record_id` (0185/0430).

## Access
Each part follows the register view of its own screen: no invoices view gives `not_visible`; no warehouse view gives `received_not_visible` and no received figure; no contract_boq view gives no order value. Nothing is filled from another source. No permission changes.

## Order key, shipments and aliases
The match key is the procurement order and the primary item code (variants are aliases of the primary item). When receipts carry shipment parents and children (Pkg E), child receipts roll up to their parent shipment and the order total is unchanged, so the match stays on the order. Invoices carry an amount, not item lines (gap G7), so the match is by value; per-line matching waits for invoice item lines.

## Tests
Web: `components/InvoiceMatchPanel.test.tsx`, sign-in endpoint list. The API figures were refactored, not changed (`match()` filters flagged orders as before). The derived fields follow the generic read-only field rendering, no web change. Not run in the builder environment: API and SQL (no database or installed dependencies).
