## 2026-12-12: Approve-all diagnostics print the unapproved rows (M5-9, test only)
**Test only — no production code, migration or setting**
- In `site-batch-async.test.ts`, after approve-all completes (L2, scope all): if the batch does not end `approved` or the approved count is not equal to the row count, the test prints the remaining unapproved rows from `import_batch_rows` (limit 8: `site_code`, `errors` and `diff` only, with no field values), the list of failed `import_batch_jobs` runs, and the batch system log from `system_log` (limit 6), and throws an error gathering them all instead of a bare count mismatch.
- The diagnostics are read-only and leak nothing into production code (no diagnostics endpoint).
