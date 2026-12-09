# Job schedulers: read-only audit (ENG-25, step 1)

Nothing in this file changes behaviour. It lists every place the API schedules work, as read from `apps/api/src` on main. Unverified points are marked.

## Shared pieces that exist today
- `JOBS_ENABLED` (config `jobsEnabled`): one global switch, checked at start-up by 11 services (all below except the one-off starters). Default on, off under test.
- Scheduler registry (migration 1097, FR-8): table `job_registry` with 9 codes, `job_enabled(code)`, Settings screen with reason and audit. Only `JobsService` reads it (`jobEnabled`).
- `job_runs` (migration 0045): run history, written through `JobRunsService` (`start`, `run`, `context`). Used unevenly (see column "Runs").
- `nextRunAt(now, zone, hour)`: next local hour, used by the chains that fire once a day.
- Time zone: `calc.timezone` setting (read by `JobsService`), a fixed project-zone constant in `IntegrityService` and `StorageJobsService` (`JOB_TIME_ZONE`).

## The implementations
| # | Where | Pattern | Cadence | What it runs | Lock | Registry switch | Runs |
|---|---|---|---|---|---|---|---|
| 1 | `jobs/jobs.service.ts` daily | `setTimeout` chain, `nextRunAt` + `calc.timezone`; once at start-up | daily | snapshot, contractor alerts, SLA escalation, calendar-year reset, weekly digest, alert rules, link triggers, no-grant notices, expiry radar, template changes, approval digest | advisory (6 uses in the file) | yes, per step (`job_enabled`) | yes (`daily`) |
| 2 | `jobs/jobs.service.ts` policy | `setInterval` 3 600 000 ms; once at start-up | hourly | `notif_policy_tick`, `media_notify_tick`, `notif_escalation_tick`, daily digest due check, approval digest | advisory, one transaction | yes (`notification_policy`, digests) | yes |
| 3 | `exports/export-schedules.service.ts` | `setInterval` 3 600 000 ms | hourly | unattended scheduled exports | advisory (1) | no | none found |
| 4 | `mail/mail.service.ts` | `setInterval` 60 000 ms | 1 min | outgoing mail queue | none found (row claim unverified) | no | 1 reference |
| 5 | `templates/import-jobs.service.ts` | `setInterval` 120 000 ms, a 10 s start-up timeout, per-job 50 ms and 250 ms timeouts | 2 min | resume of stalled imports | none found | no | 1 reference |
| 6 | `ops/ops-limits.service.ts` | `setInterval` 30 000 ms | 30 s | refresh of ops limits | none | no | none |
| 7 | `logs/integrity.service.ts` | `setTimeout` chain, fixed project zone, `INTEGRITY_HOUR` | daily | audit and security log chain checks | none found | no | yes (4) |
| 8 | `logs/job-runs.service.ts` | 5 `setInterval`s and 2 start-up timeouts | 5 min (alerts, historical waiver expiry, daily plan tick), 6 h (backup missing check), 24 h (purge), 120 s and 60 s start-up | job alert evaluation, waiver expiry, daily plan tick, backup check, run purge | none found | no | owner of the table |
| 9 | `push/push.service.ts` | `setInterval` 30 000 ms (only when push is enabled) | 30 s | due web push sends | none found | no | none |
| 10 | `integrations/outbound.service.ts` | `setInterval` 30 000 ms | 30 s | outbound integration queue | none found | no | 1 reference |
| 11 | `documents/document-text.service.ts` | `setInterval` 300 000 ms | 5 min | document text index batch | none found | no | 1 reference |
| 12 | `documents/storage-jobs.service.ts` | two `setTimeout` chains, fixed zone, `PURGE_HOUR` and `RESCAN_HOUR` | daily x 2 | purge of expired zip exports, malware rescan | none found | no | 1 reference |
| 13 | `settings/data-reset.service.ts` | `setInterval` 60 000 ms | 1 min | cool-off notices of a data reset | none | no | none |
| 14 | `registers/pm-schedules.service.ts` | no timer: a Settings table of schedules; a person presses Create draft | on demand | preventive maintenance drafts | n/a | n/a | n/a |

## Not schedulers (left alone)
One-off `setTimeout` after a commit in `master-export`, `media-export`, `zip`, `data-reset-archive` and `logs.service` (25 to 50 ms hand-offs), the poll loop in `idempotency.service`, and socket timeouts in `mail/smtp.ts` and `documents/clamav.ts`.

Two cache refreshes that read settings and run no work: `file-limits/file-limits.service.ts` (the `files.limits` values) and `schedules/schedules.service.ts` (the job-hours setting that re-arms the nightly chains). Both use a `setInterval` of their own, write nothing and send nothing. They are not jobs: no `job_runs` row, no registry switch, no lock. Left on their own timers on purpose, so the run screen shows only real work.

## What the audit shows
1. Four timer patterns: hourly `setInterval`, daily `setTimeout` chains, fixed-interval `setInterval` from 30 s to 6 h, and one-off start-up timeouts.
2. The admin registry covers 9 steps of one service. The other 13 timers cannot be switched or listed from Settings.
3. Time zone comes from three sources.
4. Locking exists in 2 services; the rest are single-instance by assumption (unverified whether the queues claim rows safely when two API instances run).
5. Run history is written by some timers and not by others, so the run screen and the job alert do not see all work.

## Plan (next steps, same PR, migrations 3060 to 3089)
One shared engine: a registry of jobs (code, cadence kind and value, local hour, zone from `calc.timezone`, lock, enabled), one runner that owns the timers, the advisory lock, the registry check and the `job_runs` row. Each existing timer becomes a handler registered with the engine with its current cadence, order and behaviour unchanged. Default OFF: a Settings switch `jobs.engine` leaves every current timer exactly as is until switched on. Registers link through the existing registry screen. Interface published in the PR body once written.
