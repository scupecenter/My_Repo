# Spec: predecessor start-date default (CP-05)

Migration 8007 (`db/sql/8007_predecessor_start_default.sql`, mirror
`apps/api/prisma/migrations/8007_predecessor_start_default/migration.sql`). Row CP-05 of the joint review
(2026-12-05), generalizing the D6 <- D5 pair of E-21 to every predecessor-linked task.

## Rule

`wf_start` on a task WITHOUT an explicit date defaults the start to the latest actual date (`actual_date`, else
`actual_start`) of the task's approved (or N/A, skipped) predecessors on the same site (`task_predecessors`, the same
resolution the lock reasons use), falling back to today when no predecessor has an actual date yet. An explicit date
is unchanged: `p_start` always wins, and the same validation (not in the future, not before 2020-01-01) applies.

## Read

`TaskSummary.suggested_start` (and so `TaskDetail`) carries the same value the engine will use: the predecessor
default, or null (meaning today). The task drawer's start field shows it as the prefilled value until a date is
typed; nothing is saved until the person acts, and the start action itself sends no date, so the server computes the
same default.

## Notes

`wf_predecessor_start(uuid)` is a new stable read (definer-owned, execute for pmis_app). `wf_start` is the 0085
definition with only the default changed. No table, grant, permission or role change.
