# LNK-S4 opt-in blocking rules (contract 0.15.4099)
Additive. New table `task_block_links` (RLS seed-write only, owner pmis_definer, KEEP in `data_reset_plan()`), two definer functions, three admin routes. Off by default: no row means no change. No role, policy or permission key; no grant widens access.

## What
- `blocked-by` (LNK-S4) lists the pending register records of the task's site as information (`linked_pending`). It never changes `blocked` or `items`.
- A rule `(register_key, task_code, enabled)` made by a System Admin in Settings makes the pending records of that register on the task's site appear as an extra reason in `items` (kind `linked_register_pending`, with the register and the count) and then `blocked` is true. The caller's view right and regions apply to the count, as for `linked_pending`.
- The rule shapes the answer of `GET /tasks/{id}/blocked-by` only. No task is locked or freed, no approval is stopped, no workflow rule is added.
- `GET /settings/task-block-links`, `POST /settings/task-block-links`, `PUT /settings/task-block-links/{id}` (enabled, reason, audit; at most 100 rules; the register must take part in a declared link, the task code must exist).

## Rollout (decRC-1)
One read (`blockedBy`) used by the task drawer and the task page; both read the same answer. Settings screen: Settings > Registers > Task block rules (EN/AR).

## Rollback
Switch a rule off, or drop the table; nothing else reads it.
