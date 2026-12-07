# REN-S7: installer migration tracking schema

The installer records each migration it runs in the tracking schema that exists on the database: `sham_admin` when `sham_admin.migrations` exists, otherwise `pmis_admin` (compatibility with databases created before the `sham_admin` schema). `track_schema()` is evaluated at run time for each migration check and each adopt insert, so a migration that touches the tracking schema cannot fail the run, and a later run never recreates an empty `pmis_admin`.

Behavior (tools/install only):
- A tracking schema is created only when neither `sham_admin` nor `pmis_admin` exists (fresh database: `pmis_admin`).
- The record insert after each migration is a DO block that picks the schema at run time, in the same transaction.
- `sham.migration_level` is kept next to the legacy `gsdn.migration_level` row; both are written for compatibility.
- `restore-drill.sh` counts recorded migrations in whichever schema exists.

The migration loop globs are unchanged (test-migration-glob.sh passes). No migration, no contract entry, no deploy.

Checked: bash -n on both scripts; local PostgreSQL 16 run records migration 8854 in sham_admin and leaves no pmis_admin.
