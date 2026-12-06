# Snag types in Settings (contract 0.15.4104, no migration)
Status: built in this PR, stacked on `register-link-catalogue-filters.md` (0.15.4103). Additive. No migration: no new table, column, role, policy, permission key or grant. Audit follow-up: an admin API with no screen.

## What
The snag-type catalogue (Q132, migration 0047) had the full admin API (`GET/POST/PATCH /snag-types`, the door `admin_save_snag_type`, a reason, If-Match and the audit) but no screen: a type was seeded by SQL only. Settings > Documents > Snag types now:

- lists every type, the hidden ones included (`GET /snag-types?include_inactive=1`): code, name, stream, blocking rule, photo rules, state;
- adds a type (code, names EN/AR, stream, blocking rule, photo rules: min count, required shots, formats, max size) — it starts active;
- edits a type (names, stream, blocking rule, blocks-preliminary-acceptance, photo rules, active) — the code is fixed; a type is hidden (`is_active`), never deleted.

EN/AR. Every change asks for a reason and is audited (`snag_type_save`); the database checks every rule again.

## Reuse and host
The same routes, door, guard (System Admin or the Document Library configuration delegate), audit and ETag. The picker of a new snag, the photo checks and the PAC/FAC blocking read the catalogue already and follow at once. No new permission key or role.

## Guards (unchanged, in the database)
Names and code shapes, photo-rule bounds (min count 0..50, up to 20 shots, formats, size 1..200 MB), the reason, the version. Rollback: hide the type.

## Not covered
- Snag severities (Q233) are a separate catalogue, unchanged.
- A hidden type stays on the snags raised with it (history), like every hidden catalogue row.
