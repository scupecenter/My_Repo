# C3-02 Order and advance pickers in the record form

Status: built in this PR (web only; the endpoints are contract 0.15.92, 0181, 0.15.330 and D58). Source: deep review area 3, C3-02 (verdict: execute). Carries C3-03 (linked-record derived preview) in the same PR.

## Requirement
`WarehouseOrderSelect` and `AdvanceSelect` were built but never rendered: seven registers name a Procurement order and fell to the plain link list (no PO / WO No. and contractor shown), and `advance_id` of an expense or settlement had no picker (no web consumer of `GET /registers/financial_advances/advance-options`).

## Decisions
- The record form of Warehouse, Issues, Quality, Change Control (`procurement_order_id`) and Car Dispatcher, Financial Advances, Invoices (`procurement_record_id`) shows `WarehouseOrderSelect`: the approved Procurement orders of the site as "PO / WO No. · contractor", from `GET /registers/{key}/order-options`.
- The expense and settlement forms of Financial Advances show `AdvanceSelect` for `advance_id`: the approved advances of the site, disbursed or in settlement, from `GET /registers/financial_advances/advance-options`. The settlement form reaches the field through the `settlement: { codes: ['advance_id'] }` rule of `TYPE_FIELDS`, so no seed change is needed (the field keeps its Expense section row of migration 0076; `register_fields` is keyed by (register_key, code), one row per code).
- Contractor: the server already reads the contractor from the chosen order (Warehouse 0181, Invoices D58) and the picker shows it, so no new derive rule is added (the review allowed "or rely on the picker"). Seeding another derive rule would change what other registers show and is left out.
- The mock API serves the order options of Change Control and Invoices and the advance options of Financial Advances (an approved, disbursed advance is seeded), so the demo build matches the real one. No new permission, endpoint, migration or setting; the pickers read what the user may already see.
- Excluded: Dismantle (has its own picker), HLC (its order is read from Procurement).

## Verification
`P4cPanels.test.tsx`: a new Invoices record shows the order picker instead of the generic link list; a new Financial Advances settlement record shows the advance picker for `advance_id` with the seeded advance listed. Registers and real-shape tests pass. Rollout: web only; revert the PR to undo.
