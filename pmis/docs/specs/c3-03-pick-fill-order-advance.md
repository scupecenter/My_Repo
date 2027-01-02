# C3-03: fill on pick — order and advance pickers (preparatory, inert)

Source: deep review area 3 row C3-03 (on link selection, auto-fill the configured fields from the linked record). Follow-up to #2987, which wires fill-on-pick to the generic link picker (`RecordLinkSelect.onPicked`) only.

## Status: inert until the RegisterDrawer wiring lands
This PR changes no user-visible behavior. It only adds the optional `onPicked` callback to the two specialised pickers. Nothing passes that callback yet:

- On main (verified 2026-12-13), `RegisterDrawer.tsx` does not render `WarehouseOrderSelect` or `AdvanceSelect` at all, and passes no `onPicked` anywhere. Its existing fill (`fillDerived`, called from the generic `RecordLinkSelect` `onChange`) is therefore not connected to these two components.
- #2982 (renders the order/advance pickers in the record form) and #2987 (the fill-on-pick setting and handler) are both still open and conflicting (`dirty`) as of 2026-12-13, so the wiring cannot be added here without duplicating their work.
- The wiring — rendering these pickers in `RegisterDrawer` and passing `onPicked` the same handler #2987 wires to `RecordLinkSelect` — lands after #2982 + #2987 merge. Only then does picking an order or an advance actually fill fields.

## Gap this prepares for
The order and advance link fields are NOT rendered by the generic picker once #2982 lands: it renders `WarehouseOrderSelect` (warehouse/issues/quality/change_control `procurement_order_id`, car_dispatcher/financial_advances/invoices `procurement_record_id`) and `AdvanceSelect` (financial_advances `advance_id`) instead. Neither component reported the pick, so picking an order or an advance could never trigger the fill — C3-03 would stay half-done for exactly the fields the auditor flagged in C3-02.

## Decision
Both pickers accept the same optional callback as the generic picker: `onPicked?: (entityId: string) => void`. It fires when a value is chosen (not when the picker is cleared). Nothing else changes: the stored value, the option list, the read-only view and the hint are untouched.

## Behavior
- Choosing an order/advance calls `onPicked(entityId)` after `onChange(value)`, if a caller supplied `onPicked`. Clearing the picker calls only `onChange(null)`.
- With no caller supplying `onPicked` (the current state on main), behavior is identical to before this PR.
- No new permission key, role, table, migration, setting or contract change. Web only.

## Tests
- Web: `P4cPanels.pickFill.test.tsx` covers both pickers — choosing a value fires `onChange` then `onPicked` with the entity id; clearing fires only `onChange(null)`. (A separate filename from `P4cPanels.test.tsx`, which #2982 creates, so the two do not collide.)
