# U-06 step a: one jobs list (migration 3925)

## Scope
- `jobs_overview(kinds, limit)` (SECURITY INVOKER, read only) over `document_export_jobs`: zip, audit, security, master and media exports in one shape, own jobs only (also for a System Admin, like the Master export list). Status set: queued, running, done, failed, expired.
- `GET /me/jobs` (`kind` comma list, `limit` 1 to 200), contract 0.15.3925, `gen:api` run.

## Not in this step (needs the owner's decision)
Import batch jobs, Master import apply jobs, `job_runs`, integrity runs, snapshot runs, alert rule runs and reset requests. Their tables are readable only through SECURITY DEFINER doors today (or only for admins), so a single list over them is a new read door with its own visibility rule. It is held until the owner says yes, and then it is added to `jobs_overview` as more kinds.
- The Jobs screen (web) follows once the second group lands; today the list is the API for the existing export screens.

## Rollout
Additive function. No table, RLS or permission key. EXECUTE: `jobs_overview(text[], integer)` to pmis_definer and pmis_app, revoked from PUBLIC.
