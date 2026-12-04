# Budget and cost tracking (0673, contract 0.15.673)

Status: built as a draft PR. Item approved by the owner (relayed 2026-11-28).

## What it does
- Setting `finance.budgets`: `{currency, lines: [{scope: site|party, ref, planned, note?}]}`, up to 500 lines, one per site or contractor. Edited in Settings > Screens > Finance hub with a reason; audited as `finance_budgets_update`.
- `GET /finance-hub/budget`: per line planned, actual, paid, open, left, used %, over. Actual = current invoices of the Invoices register that are not Cancelled, by the invoice's site and by `supplier_party_id` (read only). Rows follow the caller's regions of the Invoices register.
- Finance hub: a Budget card (EN/AR), left out when there are no lines.

## Choices (proposals, recorded)
- A guarded setting instead of a new table: no reset-plan change.
- Currency is one per set (default LYD, the currency of the Invoices register).
- No new widget switch in the Finance hub setting (that would change the ui.features section); the card shows only when lines exist.

## Out of scope
Per-line time phasing, and Earned Value (next item, uses these lines). Invoice triggers, `supplier_party_id` and `invoice_supplier_options()` are not touched.

## Earned Value (0.15.594, no migration)
Site lines: progress = approved share of the milestone-counting tasks of the site (same rule as the site map); EV = planned x progress; CPI = EV / actual (null while nothing is spent); EAC = planned / CPI; VAC = planned - EAC. Contractor lines have no progress and show dashes. Computed by the API on read, nothing stored.
