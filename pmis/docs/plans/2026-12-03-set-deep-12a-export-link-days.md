# Plan: SET-DEEP-12A export download lifetime

1. Migration 5090 (and mirror `db/sql/5090_export_days_from_ops_limit.sql`): patch the Ops limit catalogue with `export.download_days` (1 to 30, default 7) and patch `doc_job_update` to read it. Both are anchored, idempotent patches; no whole-function rebuild.
2. No `files.limits` key, no API default, no contract field, no web field: the Ops limit is edited in Settings > Security > Limits with the others.
3. Tests, spec `docs/specs/set-deep-12a-export-link-days.md`, customer note, changelog fragment, HANDOVER line.

Out of scope: the data-reset archive keep, hard internal windows.
