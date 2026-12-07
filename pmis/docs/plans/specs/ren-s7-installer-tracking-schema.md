# REN-S7: installer migration tracking schema

Problem: the installer wrote its record with `INSERT INTO pmis_admin.migrations` in the same transaction as each migration, so a migration that changes the tracking schema would fail the run, and a later run would recreate an empty pmis_admin.

Change (tools/install only):
- `track_schema()` returns sham_admin when `sham_admin.migrations` exists, else pmis_admin. It is called again for each migration check and each adopt insert.
- A tracking schema is created only when neither sham_admin nor pmis_admin exists (fresh database: pmis_admin).
- The record insert after each migration is a DO block that picks the schema at run time, in the same transaction.
- `sham.migration_level` is written next to `gsdn.migration_level`.
- `restore-drill.sh` counts recorded migrations in whichever schema exists.

The migration loop globs are unchanged (test-migration-glob.sh passes). No migration, no contract entry, no deploy.

Checked: bash -n on both scripts; local PostgreSQL 16 run records migration 8854 in sham_admin and leaves no pmis_admin.
