# Job engine (ENG-25)

One shared engine owns every scheduled timer of the API. It replaces 14 separate timer patterns listed in `job-scheduler-audit.md`. Behaviour does not change while the Settings switch is off.

## Switch
Setting `jobs.engine`, default OFF (migration 3060). It changes only through `admin_save_job_engine(on, reason, version)`, audited `job_engine_update`, with the same permission as the job registry (settings edit, all regions). Route `PUT /settings/job-engine`; `GET /settings/job-registry` returns `engine`. The Logs > Job runs screen shows the switch above the registry list. The registry version also counts the switch.

## Behaviour
- OFF: the handler runs exactly as before. No lock, no registry check, no new run row. The engine only owns the timer.
- ON: each tick reads the registry (`job_enabled(code)`, default ON), takes a cluster-wide advisory lock (a second API instance skips the tick) and writes a `job_runs` row named `engine.<code>`, then runs the handler. A failure is recorded and never thrown. A change applies at the next tick, no restart.
- Two options per timer: `perInstance` (no cluster lock; used by `ops_limits`, which keeps a copy of the limits in each process) and `ownRun` (the handler already writes its own `job_runs` row, so the engine adds none).

## Interface (`apps/api/src/jobs/job-engine.service.ts`)
- `every({ code, everyMs, startDelayMs?, perInstance?, ownRun? }, handler)`: fixed interval, optional start-up call.
- `after({ code, delayMs, perInstance?, ownRun? }, handler)`: one start-up call.
- `chain({ code, next, ownRun?, perInstance? }, handler): Promise<void>`: runs at the instant `next()` returns, then asks again. Resolves once the first run is armed.
- `rearm(code)`: sets a chain again at once (the admin hour of a nightly job changed, migration 2772): the old timer is dropped and `next()` is read again. `jobs_daily`, `storage_purge`, `storage_rescan` and `integrity_chain` read `jobHour(...)` in `next()` and re-arm on `onJobHoursChange`, as the pre-engine timers did.
- `dispatch(code, handler, opts?)`: one tick by hand, same rules.
- `registered()`: the codes registered since start-up.

## Where every timer went
| # | Code | Cadence (unchanged) | Options |
|---|---|---|---|
| 1 | `jobs_daily` | daily at the job hour, zone `calc.timezone` | ownRun |
| 2 | `jobs_policy` | hourly | ownRun |
| 3 | `export_schedules` | hourly | |
| 4 | `mail_queue` | 1 min | |
| 5 | `import_resume` | 2 min, plus 10 s after start-up | |
| 6 | `ops_limits` | 30 s | perInstance |
| 7 | `integrity_chain` | daily 03:00, fixed project zone | ownRun |
| 8 | `security_alerts`, `historical_waiver_expire`, `daily_plan` | 5 min | ownRun |
| 8 | `backup_check` | 6 h, plus 120 s after start-up | ownRun |
| 8 | `log_purge` | 24 h, plus 60 s after start-up | ownRun |
| 9 | `push_send` | 30 s, only when push is enabled | |
| 10 | `outbound_queue` | 30 s | |
| 11 | `document_text` | 5 min | |
| 12 | `storage_purge`, `storage_rescan` | daily, fixed project zone | ownRun |
| 13 | `data_reset_notices` | 1 min | |
| 14 | preventive maintenance schedules | on demand, no timer | not a timer, left alone |

The existing `JOBS_ENABLED` start-up check stays in each service. The nine registry steps inside `jobs_daily` and `jobs_policy` keep their own `job_enabled` checks, which apply whether the engine is on or off.

## Database
Migration 3060: the cadence list of `job_registry` gains `minutely`, `seconds` and `continuous`; 18 registry rows (default ON); setting `jobs.engine`; `job_engine_on()`; `job_registry_json()` returns `engine`; `admin_save_job_engine`. The setting is a guarded key (only its door writes it). No new table, role or permission key.

## Tests
`apps/api/test/job-engine.test.ts` (rules without a database), `apps/api/test/eng25-job-engine.test.ts` (migration, door, guard, audit), and a Web test of the switch on the Job runs screen.
