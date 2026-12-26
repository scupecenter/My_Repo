# Grid power purchase request parity (G-B11, G-B12, G-B13), migration 999994

Source: registers best-practice review section 2.2, items G-B11 to G-B13.

## What changes
- Setting `registers.grid_power_parity` {enabled, guard_approval, version}, seeded OFF. Guarded key; changed only by `admin_save_grid_power_parity` (reason, If-Match, audit).
- `enabled`: a grid power record in entry gets `pr_no` and `procurement_record_id` from the site's Procurement requests of scope GRID_POWER. One request: its record. Several: the PR numbers, and the record only when all are approved. Same logic as `reg_optical_fiber_link_pr`, which is patched in place and now serves both registers (no new row trigger on register_records).
- `grid_power_pr_links` door table (owner pmis_definer, pmis_app revoked, data_reset_plan KEEP, rows go with the record by cascade, reset role has SELECT and UPDATE only), `grid_power_set_pr_links`, `grid_power_pr_view`, version copy folded into `optical_fiber_pr_links_copy`.
- `guard_approval`: `grid_power_pr_guard` is called from `p4b_grid_power_approval`; approval is refused while a required request is not approved. No request required means no block.
- G-B12: the `grid_power_procurement_contractor` and `grid_power_procurement_pr_no` derive rules get `link_field: procurement_record_id` and `site_fallback: true`, only while they hold the untouched 0363 values.
- Ready-notify for the grid power flow is a rule row of `registers.ready_notify` (4216), not built here.

## Not in this migration
- The G-B14 conflict on optical fiber (own PR).
- REST routes and the web panel for `grid_power_set_pr_links` / `grid_power_pr_view` and the Settings switch card (stacked follow-up commit).
- Pairs of registers beyond grid power and optical fiber.

## Safety
Additive, idempotent, every patch anchor checked. No role, permission or grant widening.

## Procurement scope GRID_POWER (Q56)
Procurement refuses scope GRID_POWER in manual entry through `rules.refused_scopes`; the master import reads the same key to route a GRID_POWER PR-PO row to the GRID_POWER register (mig 143). That key is NOT changed. The switch writes `rules.manual_scopes {"GRID_POWER": true}` (removed when off) and the manual-entry check `reg_clean_data_base` skips those scopes. Import routing is unchanged with the switch on (tested).
