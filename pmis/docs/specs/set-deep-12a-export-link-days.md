# SET-DEEP-12A: export download link lifetime

Status: built in this PR (migration 5090, contract 0.15.2776). Superseded in shape: the number is the Ops limit, no files.limits key. Settings deep review v3, proposal 12a.

## What it does
A finished zip export can be downloaded for a number of days. The number sat inside the SQL function `doc_job_update` (7 days). It is now the Ops limit `export.download_days` (Settings > Security > Limits, with the other limits), range 1 to 30, default 7. `files.limits` has no export number, so Settings shows it once. Nothing changes until an admin saves a value.

## Rules
- A value applies to exports that finish after the save. A finished export keeps its `expires_at`.
- After `expires_at` the download answers 410 `export_expired` (existing behaviour) and the nightly storage purge deletes the stored file (existing behaviour).
- The other roughly 130 SQL interval literals stay in the code: they are internal windows, not admin choices. The data-reset archive keep (7 or 90 days) is not part of this row.

## Data and security
No table, no permission key, no role, no new grant. The limit catalogue and `doc_job_update` are patched in place by their stored text (anchored, idempotent, order-independent with the other carriers of the same limit). `doc_job_update` reads `ops_limit('export.download_days')` instead of the literal 7 days. The ceiling of 30 days is in the catalogue entry.

## Tests
`apps/api/test/file-limits.test.ts` (files.limits keeps its own numbers only), `ops-limits.test.ts` on the Ops limit branches; a full migration replay shows `doc_job_update` reading the limit.
