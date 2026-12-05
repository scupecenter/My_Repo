# Task trigger rules (TRG-PROP-3, migration 4088, contract 0.15.4088)

## Why

The trigger review found that task events open nothing: a completed task or an overdue task only shows on a screen, and a person
has to notice. A rule now opens the work when a task is completed (reaches the approved state) or becomes overdue (active past its
due date): an in-app notice, or a draft in a register with the task's fields copied in.

## Rules

`task_trigger_rules`: event (`task_completed`, `task_overdue`), action (`notify`, `open_draft`), an optional task-definition
filter (empty = every task), the target register, record type and field map for a draft, the audience (`ball_in_court` or
`system_admin`) and message for a notice, a daily cap (default 50), `enabled` (every rule starts OFF), `rev`. Managed in
Settings > Alerts > Task triggers by a System Admin with a reason; every change writes an audit row.

The field map copies from a whitelist of task fields (`task_def_title`, `due_date`, `actual_date`) into fields of the target
register (never derived fields), validated when the rule is saved.

## Firing and guards

- **Idempotency**: `task_trigger_events (rule_id, task_id)` is the fire journal and the idempotency key: a task fires a rule
  once ever, so a repeated run or a re-approval adds nothing.
- **Daily cap**: a rule fires at most `daily_cap` times per day (Africa/Tripoli).
- **Dry run**: `task_trigger_preview` lists what would fire now and writes nothing.
- **No loop by construction**: a fire writes a notice or a draft; neither completes a task, so there is nothing to recurse into.
- **Needs review**: if the target register of an `open_draft` rule is gone or inactive at fire time, the rule writes a
  `task_trigger_needs_review` audit row and is skipped; the task is never failed by a rule.
- Every fire writes a `task_trigger_rule_fired` audit row.

## Where it fires

- Completed: folded into the existing `calc_after_task_update` statement trigger (no new table trigger; the trigger budget is
  unchanged). The fold runs only when an enabled completed-rule exists.
- Overdue: `task_trigger_rules_run()`, a new daily job step (`task_trigger_rules` in the job registry; an admin can pause it).

## What a fire does

- `notify`: one in-app notification (`task_trigger`) to the task's ball-in-court holder or to every System Admin, in the
  recipient's locale, carrying the task id and the rule's message (or a default).
- `open_draft`: opens a draft in the target register through the existing `fa_new_draft` door with the mapped fields and the
  task's site and region, then tells the register's entry holders of the region. The draft is never submitted or approved by the
  system; the register's own entry, grants, Matrix and approval chain apply when a holder sends it on.

## Out of scope

Link triggers (0629/3905) and their proposals, alert rules (0342), SLA escalation (0164) are unchanged. No permission key, no
role, no grant, no profile change, nothing deleted.
