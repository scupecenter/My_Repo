# U-06: one jobs list (migration 3925)

## Scope
- `jobs_overview(kinds, limit, all)` (SECURITY DEFINER, read only). Sources: `document_export_jobs` (zip, audit, security, master, media exports), `import_batch_jobs` (`import_submit`, `import_decide`), `mi_apply_jobs` (`master_import_apply`), and, for the log-read right only, `job_runs` (`job_run`), `log_integrity_runs` (`log_integrity`) and `data_reset_requests` (`data_reset`: id, status and times only, no reason, backup or result).
- Who sees what, written in the function: own jobs always (requested_by, actor_id). With `all = true` and `log_can_read_ops()` (System Admin or the existing `admin.system_log` view, the gate the log screens use): everyone's jobs and the three log sources. `all = true` for anyone else is ignored (own jobs only, no error).
- One status set: queued, running, done, failed, cancelled, expired. Mapping: job_runs ok to done, skipped to cancelled; integrity ok to done, broken and failed to failed; reset requested and approved to queued, running and files_pending to running, completed to done.
- `GET /me/jobs` (`kind` comma list, `limit` 1 to 200, `scope` mine or all), contract 0.15.3925, `gen:api` run.

## Why definer
import_batch_jobs, mi_apply_jobs, job_runs, log_integrity_runs and data_reset_requests are readable only through definer doors today. The function is a new read door; it returns no column the existing doors do not already show to the same people, and the data reset request is cut to id, status and times.

## Not jobs
`alert_rule_runs` (fire log) and `dash_snapshot_runs` (tick log) stay out.

## Web
The Jobs screen at `/my-jobs` (`pages/MyJobs.tsx`, `api/jobs.ts`, mock `handlers.jobs.ts`, en and ar strings, test `MyJobs.test.tsx`). Own jobs by default; the check "everyone and the logs" asks `scope=all`. No navigation entry yet (route only, like My labels); a nav entry is a nav catalogue change for the owner.

## Rollout
Additive function. No table, RLS or new permission key (admin.system_log exists). EXECUTE: `jobs_overview(text[], integer, boolean)` to pmis_definer and pmis_app, revoked from PUBLIC.

## Menu entry (added with the follow-up)
`my_jobs` is a new row of `nav_item_catalogue` (heading `work`, ord 268, added in 3925; same migration, no permission key). `GET /me` adds it to `effective.nav` for every active user. The web NAV lists it after Capacity planning. Role menu hiding and the shared layout work as for any other entry.
