# Copy task entries to another site (R3-9 follow-up)

Operator note for the "Copy to another site" button in the task drawer. Web only: no migration, no new endpoint, no permission change.

## What it does
- Copies the chosen fields of one task to the task with the same code on one or more other sites: planned date, actual start, actual date, entry values.
- Source: `GET /tasks/:id`. Target: `GET /sites/:id/tasks`, then `GET /tasks/:id`. Write: the existing `PATCH /tasks/:id` with the If-Match version. The person's normal rights, locks and audit apply to every write.
- The task state is never changed. Custom values are never sent.

## Rules shown before anything is written
- A dry-run line per site says what is written and what it replaces.
- A target that already holds a different value is written only when "replace existing" is ticked.
- Skipped and listed: a missing task on the target site, a locked or non-editable task, an identical target.
- A field left empty on the source is never copied.
- Milestone actual dates on workflow v2 and later are skipped (they are set automatically).

## Repeatable task types
With repeatable task types (instance number above 1) the copy matches on task code and instance number; see the follow-up that adds this. The action never creates an instance.

## Checks
- Unit tests: `taskCopy.test.ts`; component test: `TaskCopyToSite.test.tsx`.
- Rollout: applies to every screen that opens the task drawer. Nothing to configure and nothing to migrate.
