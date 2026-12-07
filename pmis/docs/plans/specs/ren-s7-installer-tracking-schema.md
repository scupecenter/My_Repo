# REN-S7: installer migration tracking schema

Problem: migration 8854 (REN-S6 6c, PR 3492) renames schema pmis_admin to sham_admin. The installer wrote its record with `INSERT INTO pmis_admin.migrations` in the same transaction as each migration, so 8854 would fail the run, and a later run would recreate an empty pmis_admin.

Change (tools/install only):
- `track_schema()` returns sham_admin when `sham_admin.migrations` exists, else pmis_admin. It is called again for each migration check and each adopt insert.
- A tracking schema is created only when neither sham_admin nor pmis_admin exists (fresh database: pmis_admin, which 8854 then renames).
- The record insert after each migration is a DO block that picks the schema at run time, in the same transaction, so a rename inside the migration is followed.
- `sham.migration_level` is written next to `gsdn.migration_level`. Today GET /health reads only gsdn; PR 3492 makes it read sham first and fall back to gsdn.
- `restore-drill.sh` counts recorded migrations in whichever schema exists.

The migration loop globs are unchanged (test-migration-glob.sh passes). No migration, no contract entry, no deploy.

Checked: bash -n on both scripts; local PostgreSQL 16 run of the rename-then-record transaction records 8854 in sham_admin and leaves no pmis_admin.
