# Gap 33: module keys in assignments are checked

Status: built in this PR (no migration, contract adds one read-only path).

## What it does
`user_role_assignment_modules.module_key` is free text in the database. A typo or a renamed module granted nothing, silently. The bulk-assign defaults and the bulk-update patch already checked their keys. Two ways in did not: the modules a row takes from its role, and the `copy` mode (which carries the source row's keys, including old ones).

1. **One check at the point every row is made.** `tryAssign` (bulk-assign, role defaults, copy) and `tryUpdate` refuse a key that names no module with 422-style item code `unknown_module`, before the database call. A key is known when the part before the first dot is a built-in module or a custom register (the same match the database uses, so a screen key of a known module passes).
2. **A read-only report.** `GET /assignments/unknown-modules` (admin.users view) lists the keys held by current assignments that name no module, with the number of assignments and people. Nothing is changed or removed.
3. **A screen notice.** The Assignments page (Settings > People > Assignments) shows a notice above the list when the report is not empty: each stray key with its number of assignments and people, and a pointer to the bulk update. Hidden when there are none. Test `apps/web/src/pages/assignmentsUnknownModules.test.tsx`.

## Not done on purpose
No foreign key and no table (the module list lives in code plus the custom registers). Existing rows are not rewritten; the report shows what to fix, using the normal bulk-update. Guest access and delegations already validate their keys.

## Data
No migration. No table, role or permission key.
