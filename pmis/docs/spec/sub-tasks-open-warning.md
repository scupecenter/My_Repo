# Sub-tasks open warning (migration 6003, I-3 stage 2)

The I-3 spec (stage 2) reuses the sub-tasks of #586 (6002) instead of a new parent field. The only addition is a reviewer warning.

- When a record is `in_review` or `in_approval` and has sub-tasks (`sub_tasks.parent_kind = 'record'`, not removed) whose state is not `done`, `reg_warnings(record)` returns one more warning: `{path: '/sub_tasks', code: 'sub_tasks_open', message}` with the count.
- It never blocks: nothing is refused and no record or sub-task changes. Only a caller who may read the record's region sees it (`app_region_read`, as the sub-task list does).
- `reg_warnings` is wrapped once by renaming the current function to `reg_warnings_pre_6003`, so the migration applies before or after 4208 (blocked_by_open).
- Not covered: the records linked by link types that #1824 counts as checklist items. Add them to the count after #1824 lands if wanted.
