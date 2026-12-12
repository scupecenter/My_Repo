# Report2 A1/A2: separate worker process, complete job registry and run history (migration 8040)

## A1 - process role
`PROCESS_ROLE=api|worker|all`, default `all` (the historical single process: HTTP plus every background loop), so an
existing deployment changes nothing until it opts in. `api` serves HTTP only: `jobsEnabled` is false, so no loop timer is
armed. `worker` bootstraps the same module (every loop timer armed, subject to `JOBS_ENABLED` and the registry), opens no
HTTP port, and stays alive on a keep-alive timer until the shutdown hooks run. An unknown role refuses to start.
Split deployment: one process `PROCESS_ROLE=api`, one `PROCESS_ROLE=worker` (`npm run start:worker`), same env otherwise.
Request-triggered work (zip/master exports, import chunks) still runs under the requester's context in the process that
took the request; only the scheduled loops move. The in-process settings caches (ops limits, file limits, job hours)
refresh in both roles, as before.

## A2 - registry and runs
Every scheduled loop has a `job_registry` row (31 codes, `JOB_REGISTRY_CODES` in `apps/api/src/jobs/job-gate.ts`), seeded
default ON by migration 8040 (cadence `minutes` added). The code equals the `job_runs` name of the pass. Timers ask the
shared `gated()`/`jobEnabled()` helper before a pass; a missing row or a failed read means ON, so a registry problem
never silently stops a safety loop. Direct calls (tests, the audited run-now door, the request-path cool-off notice) are
not gated. Settings are the existing full door: Logs > Job runs lists every row, switch with a reason, version (ETag)
and the audit row `job_registry_update` (`admin_save_job_registry`, 1097); no new permission key, table or grant.
The five passes that wrote no `job_runs` row now write one per pass: `dashboard_snapshot`, `contractor_alerts`,
`sla_escalation`, `export_schedules` (hourly, including nothing due) and `data_reset_cooloff` (timer pass only).
External channels keep their own OFF defaults (SMTP, VAPID push, outbound destinations, weather, OCR); a registry row
never switches an external channel on.

## Preserved work
Supersedes as one clean carrier, without closing them: #2047 (the four missing daily steps, dirty), #2032 (registry for
the loops outside jobs.service, blocked; codes aligned to run names) and the registry part of #1947 (adjacent shared
engine, default OFF; not duplicated - the role split plus the shared gate is the mechanism here).
