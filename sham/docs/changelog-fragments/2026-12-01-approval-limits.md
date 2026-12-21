## 2026-12-01 (finance): Approval limits by role and amount (FINAL-S5, part 3)
**New**
- The `approvals.limits` setting (empty by default, so nothing changes): a row per register, role, level, maximum amount and amount field. Every signed-in user reads it, and the System Admin saves it with a reason, a step-up check and a version (If-Match), with audit.
- When a holder of a named role approves a record with an amount above the limit, the approval is refused with a 409 message naming the limit and the next level, and the record stays in place. The System Admin is not refused, and their override is recorded in the audit log.
**Screen**
- Settings > Workflow > Approval limits (System Admin): a table of rows saved with a reason and a step-up check, in Arabic and English.
**Open**
- No currency handling at this stage.
