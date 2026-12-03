# SET-DEEP-12A: export download link lifetime

Status: built in this PR (migration 2773, contract 0.15.2773). Settings deep review v3, proposal 12a.

## What it does
A finished zip export can be downloaded for a number of days. The number sat inside the SQL function `doc_job_update` (7 days). It is now the fifth key `export_link_days` of the setting `files.limits` (Settings > Data > Files and exports limits), range 1 to 30, default 7. Nothing changes until an admin saves a value.

## Rules
- A value applies to exports that finish after the save. A finished export keeps its `expires_at`.
- After `expires_at` the download answers 410 `export_expired` (existing behaviour) and the nightly storage purge deletes the stored file (existing behaviour).
- The other roughly 130 SQL interval literals stay in the code: they are internal windows, not admin choices. The data-reset archive keep (7 or 90 days) is not part of this row.

## Data and security
No table, no permission key, no role, no new grant. `file_limits_json()` and `admin_save_file_limits()` are replaced with the fifth key (same owner pmis_definer, same EXECUTE grants, same admin.settings edit, reason, If-Match and audit row `file_limits_update`). `doc_job_update` is replaced with one changed expression: `make_interval(days => file_limits_json()->>'export_link_days')`. The ceiling of 30 days is in the SQL, the API schema and the web editor.

## Tests
`apps/api/test/file-limits.test.ts` (defaults, SQL/code range match, strict PUT body, the SQL reads the setting and has no 7-day literal), `FileLimitsSettings.test.tsx` (field shows 7, server refuses 0 and 31).
