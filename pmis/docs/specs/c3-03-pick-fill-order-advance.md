# C3-03: fill on pick — order and advance pickers

Source: deep review area 3 row C3-03 (on link selection, auto-fill the configured fields from the linked record). Follow-up to #2987, which wired fill-on-pick to the generic link picker (`RecordLinkSelect.onPicked`) only.

## Gap
The order and advance link fields are NOT rendered by the generic picker. #2982 renders `WarehouseOrderSelect` (warehouse/issues/quality/change_control `procurement_order_id`, car_dispatcher/financial_advances/invoices `procurement_record_id`) and `AdvanceSelect` (financial_advances `advance_id`) instead. Neither component reported the pick, so picking an order or an advance could never trigger the fill — C3-03 would stay half-done for exactly the fields the auditor flagged in C3-02.

## Decision
Both pickers accept the same optional callback as the generic picker: `onPicked?: (entityId: string) => void`. It fires when a value is chosen (not when the picker is cleared). Nothing else changes: the stored value, the option list, the read-only view and the hint are untouched.

## Behavior
- Choosing an order/advance calls `onPicked(entityId)` after `onChange(value)`. Clearing the picker calls only `onChange(null)`.
- The `RegisterDrawer` wiring (passing `onPicked` to these two pickers, the same handler #2987 wires to `RecordLinkSelect`) lands after #2982 + #2987 merge — it cannot apply to main before either of them, so it is a follow-up, not part of this PR.
- No new permission key, role, table, migration, setting or contract change. Web only.

## Tests
- Web: `P4cPanels.test.tsx` is created by #2982 (not duplicated here); CI runs it. No PostgreSQL in the build sandbox; CI is the check.

## Wiring (AUTO-ONPICKED-3019)
`RegisterDrawer` now passes `onPicked` to `WarehouseOrderSelect` and `AdvanceSelect`, the same handler it gives `RecordLinkSelect` (fills the empty configured fields from the linked record, marks them as filled, shows the preview, does not overwrite what the user typed). The pairs to fill are the ones configured in Settings > Pick fills (#2987); a link field with no configured pair fills nothing, so behaviour stays unchanged until an admin configures one. This branch carries the merge of #3019, #2987 and #2982 (its base); it shrinks to the wiring once they merge. Tests: `P4cPanels.test.tsx` (order and advance pickers fire `onPicked` on choose, not on clear).

## Access notes (audit of #3172)
- View rights: `PickFillsService.values` requires `view` on the register being edited and on the target register of the link (`requireRegions`) before it calls the functions. Inside, `pick_fill_values` and `pick_derive_preview` read only an approved, current, non-void record the caller may read by region (`app_region_read`), and return only the configured source fields or derived outputs, never the record or its documents.
- `GRANT SELECT ... audit_log TO pmis_definer`: both functions are SECURITY DEFINER and write an audit row through `log_audit_write`, whose `INSERT INTO audit_log ... RETURNING audit_log.id` needs SELECT on the column it returns. It gives no caller any read of audit_log (the functions return only the values above).
