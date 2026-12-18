# Copy task entries to another site (R3-9F)

Re-land of #1165 and #1715 on main. Web only: no migration, no endpoint, no permission change.

## Scope
A button "Copy to another site" in the task drawer copies the chosen parts of one task (planned date, actual start, actual date, entry values) to the task with the same code on one or more other sites. Same save permissions as today: every write is the existing `PATCH /tasks/:id` with the If-Match version, so rights, locks and audit apply. This is not duplicating a task inside one site; that is R3-9R (repeatable task types, separate PR, default off).

## Rules
- A dry run per target site shows what is written and what it replaces before anything is saved.
- A target that already holds a different value is written only when "replace existing" is ticked.
- Skipped and listed: no task on the target site, a locked or non-editable task, an identical target.
- A field empty on the source is never copied. Custom values are never sent. The task state never changes.
- Milestone actual dates on workflow v2 and later are skipped (set by the system).

## Rollout
Every screen that opens the task drawer. Nothing to configure or migrate.

## Open point for the owner
The approval text mentions "an exception in Settings" (for example an inspection visit that repeats normally). This build covers it with the per-use "replace existing" choice and, for a task that repeats inside one site, with the repeatable flag of R3-9R. A separate Settings switch is not built; say if one is wanted.

## Tests
`taskCopy.test.ts` (dry-run planning) and `TaskCopyToSite.test.tsx` (dialog).
