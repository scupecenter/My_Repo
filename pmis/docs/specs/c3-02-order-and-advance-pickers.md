# C3-02 Order and advance pickers in the record form

Status: built in this PR (web only; the endpoints are contract 0.15.92, 0181 and D58). Source: deep review area 3, C3-02 (verdict: execute).

## Requirement
`WarehouseOrderSelect` and `AdvanceSelect` were built but never rendered. Seven registers name a Procurement order and fell to the plain link list (no PO / WO No. and contractor shown); `advance_id` of a settlement had no picker.

## Decisions
- The record form of Warehouse, Issues, Quality, Change Control (`procurement_order_id`) and Car Dispatcher, Financial Advances, Invoices (`procurement_record_id`) shows `WarehouseOrderSelect`: the approved Procurement orders of the site as "PO / WO No. · contractor", from `GET /registers/{key}/order-options`. The field name per register is one table, `ORDER_PICKER_FIELD`.
- The expense and settlement forms of Financial Advances show `AdvanceSelect` for `advance_id`: the approved advances of the site, disbursed or in settlement, from `GET /registers/financial_advances/advance-options`. The settlement form reaches the field through the `settlement: { codes: ['advance_id'] }` rule of `TYPE_FIELDS`, so no seed change is needed (`register_fields` is keyed by (register_key, code), one row per code).
- Contractor: the server already reads the contractor from the chosen order (Warehouse 0181, Invoices D58) and the picker shows it, so no new derive rule is added (the review allowed "or rely on the picker"). Seeding another derive rule would change what other registers show and is left out.
- The mock API serves the order options of Change Control and Invoices and the advance options of Financial Advances as well (an approved, disbursed advance is seeded), so the demo build matches the real one. No new permission, endpoint, migration or setting; the pickers read what the user may already see.
- Excluded: Dismantle (has its own picker), the grid-power register (its order is read from Procurement).

## Verification
`p4c.test.tsx` (the Invoices form shows the order picker with the contractor and not the plain link list; the table names the seven registers) and `P4cPanels.test.tsx` (a new settlement record shows the advance picker for `advance_id` with the seeded advance listed); registers and real-shape tests pass. Rollout: web only; revert the PR to undo.
