# R3-9 follow-up - Copy to another site per task type and instance number (on #1174)

Status: draft. No migration, no contract change. Web only.

The task copy (R3-9 follow-up for tasks) understands repeatable tasks (migration 1148, #1174): a task is identified by its type code and its instance number (1 unless the type is repeatable).

## What it does

- The copy plan matches the target task by `task_code` **and** `instance_no` (default 1).
- The dry run and the results name the instance (`taskCopy.s_*` messages carry the number).
- An instance above 1 is **not created here**: adding one needs the workflow editor right and a step-up, so the target site must already have that number (`missing` instance says so).

## Out of scope

- Creating instances on the target site.
- Anything else beyond the instance-aware matching on top of the task copy.
