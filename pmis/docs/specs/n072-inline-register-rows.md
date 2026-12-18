# N-072 - Register rows open inline

Status: draft. No migration, no contract change. Web only.

A register row in Tables expands inline to a read-only peek; the record drawer stays the place to edit.

## What it does

- `RowPeek` shows, for the expanded row, its **sub-tasks** with state and progress, and its **last 3 comments** (`useSubTasks`, `useRegisterComments`).
- Read only: nothing here opens an editor; the record drawer stays the place to edit.
- A **global** record (no region) takes no sub-tasks, so only comments show.
- EN+AR strings (`peek.*`, `subtasks.*`).

## Out of scope

- Editing anything from the peek.
- More than the last 3 comments.
