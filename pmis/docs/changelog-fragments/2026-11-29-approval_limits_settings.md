## GR-7c: Approval Limits by Amount (migration 3820)

### إضافة
- the Settings table of approval limits by amount (who may approve a purchase order or advance above an amount) and its master switch, OFF by default. Table and switch only: no enforcement.

### Rollout
- Applies to: a new global register holding the limit rows (scope, from amount, approver role, note), editable like every register, plus the setting approval_limits with enabled = false. NOT applied: enforcement. Checking a limit when a purchase order or an advance is approved changes the approval (permission) logic, which this build does not touch; it waits for a decision of the project owner (decGR7c: OFF by default, complete settings, links and relations working once enabled). Named follow-up: the enforcement hook plus the Settings switch screen.
