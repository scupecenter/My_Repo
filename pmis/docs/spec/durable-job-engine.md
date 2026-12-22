# Durable job engine (migrations 99995/99996, contract 0.15.99996)

One generic queue on PostgreSQL for work that must survive a restart and
must not run twice. No Redis, no new dependency: the claim is
`FOR UPDATE SKIP LOCKED`, the pattern the integration outbox (9572) and the
Zoom queue (99988) already use, generalised into one engine instead of a
new per-feature queue. The existing scheduled loops keep their doors and
their `job_registry` switches; this engine is for queued units of work.

## Guarantees

- **No loss.** Enqueue (`durable_job_enqueue`) runs inside the caller's
  transaction, so the job exists if and only if the business write commits.
  A claimed job whose worker dies is recovered when its lease expires.
- **No duplication.** Claim hands each row to exactly one worker
  (SKIP LOCKED), a unique `(queue, idempotency_key)` makes a retried
  enqueue return the first row, and the claim-token fencing means a worker
  that lost its lease cannot complete or fail the job afterwards.
  Execution is therefore at-least-once across a crash (a handler that ran
  but whose completion was lost runs again); handlers that touch the
  outside world key that effect by the job id or idempotency key, as the
  outbound doors already do.
- **Bounded retry.** Attempts count at claim time, so a job that crashes
  every worker still exhausts `max_attempts`. Failure reschedules with
  exponential backoff (5s doubling, 1h cap, deterministic jitter);
  exhaustion or a non-retryable failure moves the row to the dead letter
  (`status='dead'`), audited (`durable_job_dead`) and alerted to System
  Admins. An admin requeues with a reason (`durable_job_requeue_dead`,
  audited `durable_job_requeue`).

## Shape

- Table `durable_jobs`: queue, kind, JSON payload (object, at most 256 KB),
  idempotency key, status (`pending|running|succeeded|dead`), priority,
  `run_at`, attempts/max_attempts, lease owner/expiry/heartbeat, claim
  token, last error, result. Guarded, forced RLS, definer-only doors,
  data-reset KEEP.
- Doors: enqueue needs a signed person or job context; claim, heartbeat,
  complete, fail, recover and purge run only as the signed `durable_jobs`
  job; dead-letter list and requeue need `admin.settings` edit.
- Worker (`apps/api/src/jobs/durable-jobs.service.ts`): register one
  handler per kind, enqueue with or without the caller transaction. Every
  process with jobs enabled polls (1s) and listens on
  `pg_notify('durable_jobs')`; the registry switch `durable_jobs`
  (Logs > Job runs, seeded ON) pauses claiming, never enqueue. Built-in
  kind `system.noop` proves the path on a fresh install.
- Retention: succeeded rows purge after 30 days, dead rows after at least
  30 days, swept daily by the worker.

## Tests

`apps/api/test/durable-jobs.test.ts`: idempotent enqueue, two workers
draining 20 jobs with no duplicate execution, heartbeat and fencing,
restart recovery after lease expiry, backoff then dead letter then admin
requeue, non-retryable dead letter, stats.

## Circuit breaker, settings and monitor (migration 99996, contract 0.15.99996)

- **Circuit breaker per (queue, kind)** in `durable_job_circuits`, shared by
  every worker process, with the 99994 integration-breaker state machine and
  setting names: `failure_threshold` consecutive failures open the circuit,
  the claim then skips that kind without burning an attempt for
  `open_seconds`, half-open admits at most `half_open_probes` concurrent
  probes, `success_threshold` probe successes close it and one probe failure
  re-opens it. Complete/fail/recover record the outcome in the same doors;
  open/close transitions are audited (`durable_job_circuit_opened` /
  `durable_job_circuit_closed`) and an open circuit alerts System Admins
  through the central notifications unit when `circuit.alert` is on. An
  admin resets a circuit with a reason (`durable_job_circuit_reset`,
  audited). Guarded, forced RLS, definer-only, data-reset KEEP.
- **Full settings** in the settings store under `jobs.durable`, declared in
  the central settings registry: automation master switch, concurrency,
  poll interval, lease seconds, retention days, default max attempts, retry
  backoff base/cap and the circuit settings (`enabled`,
  `failure_threshold`, `open_seconds`, `half_open_probes`,
  `success_threshold`, `alert`). Defaults are exactly the 99995
  compiled-in values. The master switch and the `durable_jobs` loop switch
  both pause claiming, never enqueue, enforced in the claim door itself so
  no worker process can claim past an admin pause. The worker re-reads the
  settings every tick; a save takes effect without a restart and a failed
  read keeps the last known settings.
- **Monitor and controls** on Logs > Job runs: `GET /settings/durable-jobs`
  (settings in force, loop state, live counts, circuits, dead letter),
  `PUT /settings/durable-jobs/settings` (reason, version, audited
  `durable_job_settings_update`), `POST /settings/durable-jobs/dead/{id}/requeue`
  and `POST /settings/durable-jobs/circuits/reset` (reason, audited).
  `admin.settings` edit in the database doors; no new permission key.
- The worker service routes through `DbCallService`, so the engine adds no
  `DbService`/`$queryRaw` file to the C4 ratchet.
