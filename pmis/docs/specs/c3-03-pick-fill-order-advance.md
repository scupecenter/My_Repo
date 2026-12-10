# C3-03: fill on pick — order and advance pickers

Source: deep review area 3 row C3-03 (on link selection, auto-fill the configured fields from the linked record). Follow-up to #2987, which wired fill-on-pick to the generic link picker (`RecordLinkSelect.onPicked`) only.

## Gap
The order and advance link fields are NOT rendered by the generic picker. #2982 renders `WarehouseOrderSelect` (warehouse/issues/quality/change_control `procurement_order_id`, car_dispatcher/financial_advances/invoices `procurement_record_id`) and `AdvanceSelect` (financial_advances `advance_id`) instead. Neither component reported the pick, so picking an order or an advance could never trigger the fill — C3-03 would stay half-done for exactly the fields the auditor flagged in C3-02.

## Decision
Both pickers accept the same optional callback as the generic picker: `onPicked?: (entityId: string) => void`. It fires when a value is chosen (not when the picker is cleared). Nothing else changes: the stored value, the option list, the read-only view and the hint are untouched.

## Behavior
- Choosing an order/advance calls `onPicked(entityId)` after `onChange(value)`. Clearing the picker calls only `onChange(null)`.
- The `RegisterDrawer` passes `onPicked` to both pickers, the same handler (`onPicked(field, id)`, the `/registers/{key}/pick-fill/{field}` call that fills only empty fields) as the generic `RecordLinkSelect`. Done in the PR that carries #2982's pickers, #3019's callback and this wiring together.
- No new permission key, role, table, migration, setting or contract change. Web only.

## Tests
- Web: `P4cPanels.test.tsx` is created by #2982 (not duplicated here); CI runs it. No PostgreSQL in the build sandbox; CI is the check.
