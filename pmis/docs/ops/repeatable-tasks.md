# Repeatable task types

A task type (task definition) can be marked **repeatable** in the workflow editor (the "Repeatable" switch on the task row; `PUT /workflow/versions/{version}/tasks/{task}/repeatable`, the task definitions edit right, reason required, audited, part of the editor's undo and pending list). The switch is OFF for every type: nothing changes until someone turns it on.

- A site holds one task per type (instance 1). For a repeatable type a person with the task add right can add instance 2, 3, ... (the "Add instance" button in the task drawer, `POST /workflow/task-instances`, reason required, audited). A type that is not repeatable refuses the add, and the database refuses a direct insert of instance 2 or more.
- Key: `(site, task type, instance_no)`. Existing rows are all instance 1.
- Every existing lookup of "the task of this type at this site" reads instance 1 (29 stored functions and the two Site master views), so the workflow engine, gates, SLA, kanban, reports, imports and the dashboards behave as before. Instances above 1 are listed as rows of their own and follow their own state; they do not satisfy or block the predecessors of other tasks.
- Site merge: instances above 1 clash by their own number (`<task type>/<n>`).
- A copied workflow draft keeps the flag.
- Migration 1779 patches the stored text of each function in place (anchored, run twice safely, error when the anchor is missing). The mirror is `pmis/db/sql/1779_repeatable_tasks.sql`.
- No new table, so nothing is added to the data reset plan. No permission change.
