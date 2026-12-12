# Delete door for custom registers (SUP-64)

Status: built (draft PR). Contract: no change (no endpoint, no screen). Migration: 2030.

A custom register could be hidden but never deleted (migration 0592: hide, never delete). Whatever creates one leaves the definition, its columns, its template and its records behind. In the shared test database the leftover register of custom-registers.test bumps TPL-MASTER on every enable and races the upload tests; their guard is one retry on outdated_version (PR #1526). The two files also run one after the other now (see Test change), so the race has no window left.

## What the migration adds

`admin_register_delete(p_key, p_reason, p_version)`, a SECURITY DEFINER door owned by the definer role, no endpoint and no screen in this change. It checks the System Admin (or a delegate of fields.edit for all regions) inside, takes a reason, and removes one custom register:

1. the record locks and the records (register_records has no cascade from the definition; the locks restrict);
2. the template versions and the upload/download template (only an enabled register has them), then one `tpl_sync_all()`;
3. the definition itself; columns, register links and matrix rows go with it by the existing cascades.

A register with import batches is refused: the import history is audit and is never deleted here. Record drafts of the register are left, as in the Settings data reset.

## What it never touches

Grants: nothing is deleted from the roles, the module grants or the delegations. The shared hub key `registers.custom` stays in the catalogue for the other custom registers. Built-in registers are refused, like at every register admin door.

## Test change

- custom-registers.test.ts removes the registers it makes in afterAll, through the door.
- Root cause of the race: both files share one test database, and a custom register enable bumps TPL-MASTER while upload-policy.test builds and applies a Master file. Both files now take one Postgres session advisory lock (`lockSharedMasterTemplate` in test/helpers.ts) before they start their app, and hold it until their connection closes, so they run one after the other. The lock is test-only: no migration, no grant, no setting.
- #1526's retry-once guard in upload-policy.test.ts stays as a second line of defence.

## Connections

Registers: custom registers (Settings). Templates: TPL-* of the register, TPL-MASTER sync. Audit: one `register_delete` line with the before snapshot and the record count. Permissions: no new module, no new key, no seeded grant. Data reset: unchanged (custom_registers stays a resettable part).
