# Approval Limits by Amount register (GR-7c, migration 3820)

The limit rows and the switch. The switch is the setting approval_limits.enabled and is false in the seed. Nothing reads the rows yet, so turning it on changes no behaviour until the enforcement follow-up is approved and built.

- Key and module: `approval_limits`. Two approval levels, several records per site. Template: `TPL-APPROVAL-LIMITS`.
- Lists are editable in Settings > Dropdown lists. Register links are declared in Settings > Register links (switched off for enforcement until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded.
- Data reset: one part (`approval_limits`) in `data_reset_parts()`.
- Rollout: Applies to: a new global register holding the limit rows (scope, from amount, approver role, note), editable like every register, plus the setting approval_limits with enabled = false. NOT applied: enforcement. Checking a limit when a purchase order or an advance is approved changes the approval (permission) logic, which this build does not touch; it waits for a decision of the project owner (decGR7c: OFF by default, complete settings, links and relations working once enabled). Named follow-up: the enforcement hook plus the Settings switch screen.
