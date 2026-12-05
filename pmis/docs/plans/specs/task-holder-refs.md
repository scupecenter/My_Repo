# Task and step holders are real references (links and relations gap 24)

Migration 4281, contract 0.15.4281. Stacked on gap 23 (migration 4280, which also redefines `role_in_use()`); this migration's definition is the 4280 one plus one clause.

## What it is
`task_instances.ball_in_court_role_id`, `task_instances.ball_in_court_group_id` and `workflow_steps.holder_group_id` have been plain UUID columns since 0001_init. The database could not refuse a dangling id, and `role_in_use()` did not count tasks that wait on a role.

## What changed
- Three foreign keys, named `*_idfk`, added by the 0182 method: NOT VALID first, then VALIDATEd when the column holds no orphan. With orphans the constraint stays NOT VALID (new and changed rows are checked, old rows are not touched), a NOTICE names the count, and `fk_orphan_report()` lists it later. No row is edited or deleted.
- Role: ON DELETE RESTRICT (a role is deactivated, never deleted; `roles_guard` uses `role_in_use`).
- Group: ON DELETE SET NULL. The data reset (151, part roles) deletes groups; a reset that keeps the sites must not fail on a task that waits on a deleted group.
- `role_in_use()` counts tasks that wait on the role.
- `Role.task_count` and `Group.task_count` (tasks that wait on them), shown on the role and group screens when above zero.

## What did not change
Who is eligible, who is notified, matrix rules, task states. The wf_* functions are untouched; they write ids that matrix_save already checked.

## Settings
None. A reference and a count, no rule to switch.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| FK on the three columns | applied (NOT VALID, validated when clean) |
| role_in_use counts tasks | applied |
| Used-by counts on role and group screens | applied |
| Prisma relations | skipped: the columns stay plain in the schema, as 0182 did |
| Fix for old orphans | skipped: reported by fk_orphan_report(), never edited |

## Tests
API (task-holder-refs): an unknown role or group is refused on update (23503); `role_in_use` is true while a task waits and the delete is refused; `task_count` on role and group; deleting a group clears the pointer; the three constraints are listed by `fk_orphan_report()`. Web: the count shows above zero and is hidden at zero.
