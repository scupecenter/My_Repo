# REN-S7: installer migration tracking schema

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

The installer records each migration it runs in the tracking schema that exists on the database: `sham_admin` when `sham_admin.migrations` exists, otherwise `pmis_admin` (compatibility with databases created before the `sham_admin` schema). `track_schema()` is evaluated at run time for each migration check and each adopt insert, so a migration that touches the tracking schema cannot fail the run, and a later run never recreates an empty `pmis_admin`.

Behavior (tools/install only):
- A tracking schema is created only when neither `sham_admin` nor `pmis_admin` exists (fresh database: `pmis_admin`).
- The record insert after each migration is a DO block that picks the schema at run time, in the same transaction.
- `restore-drill.sh` counts recorded migrations in whichever schema exists.

The migration loop globs are unchanged (test-migration-glob.sh passes). No migration, no contract entry, no deploy.

Checked: bash -n on both scripts; local the database run records migration 8854 in sham_admin and leaves no pmis_admin.

## Done (verified 2026-12-09)

- track_schema() in tools/install/install-ubuntu.sh and migration-checksums.sh
- runtime pick of the tracking schema (sham_admin or the legacy name)
- infra/restore-drill.md
- tools/install/test-migration-glob.sh
