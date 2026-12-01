# LH-4: warning for a link value that fails its catalogue entry (R3-19)

Source: user decision of 29 Nov 2026, round 3, decision 19 of 40: validate links when a record is saved, for every link field; a rule generated from the links catalogue (the target exists and is live, and is of the same site or region when the link requires it), with the same function used in import.

## What this change does
- Migration 1003 adds `register_link_warnings(register, data, site)`. It applies the same test as `register_link_rules` (migration 0410: the current record of the target register, the declared state and type, the data filters, the region read rule, the same-site rule) but only reports. It never raises and never writes.
- The record reader adds the result to the record's existing `warnings` list (same list and shape as `list_other`), one query per page. A save returns the saved record through the same reader, so the warning is in the response of a create or an update, not only when the drawer is opened later.
- The record drawer already shows `warnings`; texts are in English and Arabic.
- `register_links.enforce` is unchanged: it stays off unless an administrator switches it on, and when on it still refuses the save as before. This change refuses nothing.

## What it does not do
- No blocking: a blocking rule needs its own decision before it is switched on.
- Import: the staging of a register sheet calls the same function and stores the list in the existing `import_batch_rows.warnings` of the row. It is a warning only: a row with an error carries none, and nothing about the row changes.
- List screens: the warning shows in the drawer, as for every other warning.

## Rights
No grant, role, policy or default change. The function is read-only and reads only what the caller's record reader already reads.

## Tests
API test of the function and of the warning on a save response (`register-links.test.ts`, run in CI); i18n and drawer tests.

## Rollout
Additive. One migration, no setting. Applies to every register with an active row in `register_links`.
