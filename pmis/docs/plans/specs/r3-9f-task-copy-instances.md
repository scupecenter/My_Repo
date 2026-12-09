# Copy to another site per task type and instance number (R3-9F with R3-9R)

Re-land of #1175 on the re-landed R3-9R (#1800, migration 1779) and R3-9F (#1801). Web only: no migration, no endpoint, no permission change.

## Scope
When a task type is repeatable (instance number above 1), "Copy to another site" matches the target task by task code and instance number, and the dialog shows the instance number. A target that has no task with that instance number is skipped and listed; the action never creates an instance (adding one is the add-instance action of R3-9R). With the flag off nothing changes: instance 1 only.

## Not covered
No new endpoint, no table, no grant. Stacked: merge after #1800 and #1801.

## Tests
`taskCopy.test.ts` and `TaskCopyToSite.test.tsx` (instance matching, missing instance skipped).
