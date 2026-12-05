# Missing db/sql mirrors

Status: built in this PR (no migration; contract line 0.15.4638 only). Spec kept for the decisions.

## Agreed requirements
Parent assignment 2026-12-03: a scan of every migration on main found the folders without a db/sql mirror; add the missing ones as byte-identical copies under the #1975 naming rule (db/sql/<number>_<name>.sql, same number and name as the migration folder), with a test proving the mirrors match.

## What was built
- `db/sql/0422_section_ar.sql`: byte-identical copy of migration `0422_section_ar` (added by #459 without a mirror).
- `apps/api/test/mirror-files.test.ts`: every migration folder has a mirror file (by its own name or a documented drifted one), and `422_section_ar.sql` is byte-identical to its migration.

## Decisions recorded
- `0001_init` keeps no mirror by design (the mirror series starts at `001_audit_append_only`).
- Four legacy mirrors sit under a drifted name and are byte-identical to their migrations: `107_dashboard_settings.sql` (0108_f20_dashboard_settings), `545_name_ar.sql` (0546_name_ar_backfill), `1092_party_type_map.sql` (1092_party_type_map_settings), `1093_scope_flags.sql` (1093_scope_flags_settings). The #1975 CI check gates only added files, so they pass. Rename or leave: raised to the parent.
