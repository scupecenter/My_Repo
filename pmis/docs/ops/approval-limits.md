# Approval limits by amount (GR-7c)

Off by default. Switch it on in Settings > Registers > Approval Limits (a reason is recorded in the audit).

## Rules (decided 2026-12-04)
- Scopes: the Approval Limits register rows (`limit_scope` PO, WO, Advance or Invoice, `amount_from`, `amount_to`, `approver_role` or `approver_user`).
- Where: every approval at an approve level (single, batch and historical paths). The check is the trigger `approval_limit_guard` on `register_level_actors` (migration 3825).
- Amount (LYD only): Advance = `requested_amount`; Invoice = `amount`; PO / WO = `po_wo_amount`, a new optional field (PO / WO Amount, LYD) on the Procurement register added by migration 3825, configurable like any register field; old records have it empty and are not limited.
- A row applies when the scope matches and `amount_from` <= amount <= `amount_to` (empty = no upper end). If one or more rows apply, the approver must be named by one of them (the person, or a role code or English name the person holds now). If no row applies, nothing is refused.
- Delegation: a person acting under a delegation is judged by the delegator's limit.
- Refusal: 409 `approval_limit_exceeded`. The record stays where it is and waits; nothing is escalated automatically.

## Rollback
Set the switch off. The trigger then returns at once. No data is changed by the check.
