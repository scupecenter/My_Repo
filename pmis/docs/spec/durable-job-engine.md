# Durable job engine (migration 99995, contract 0.15.99995)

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
