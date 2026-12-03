# Plan: SET-DEEP-12A export link lifetime

1. Migration 2773 (and mirror `db/sql/2773_export_link_days.sql`): fifth key in `file_limits_json()` and `admin_save_file_limits()`, expiry of `doc_job_update` from the setting.
2. API: `export_link_days` in FILE_LIMIT_DEFAULTS, ranges, the PUT schema and the service type.
3. Contract 0.15.2773: required key in `FileLimitsInput`, range in `FileLimits.ranges`; regenerate `schema.d.ts`.
4. Web: one more field in the existing editor, EN and AR labels, mock handlers.
5. Tests, spec `docs/specs/set-deep-12a-export-link-days.md`, customer note, changelog fragment, HANDOVER line.

Out of scope: the data-reset archive keep, hard internal windows.
