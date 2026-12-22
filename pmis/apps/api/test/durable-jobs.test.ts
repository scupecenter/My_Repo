import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service';
import { DbCallService } from '../src/db/db-call.service';
import { DurableJobsService, NonRetryableJobError } from '../src/jobs/durable-jobs.service';
import { JOB_REGISTRY_CODES } from '../src/jobs/job-gate';
import { superDb, testConfig } from './helpers';

/**
 * Migration 99995: the durable job engine. Real PostgreSQL, real doors, two
 * worker instances on one queue: exactly-once claim under concurrency,
 * idempotent enqueue, lease/heartbeat fencing, restart recovery after a
 * lost lease, retry backoff and the dead letter with admin requeue.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '99995_durable_job_queue', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '99995_durable_job_queue.sql'), 'utf8');
const migration96 = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '99996_durable_job_circuit_settings', 'migration.sql'), 'utf8');
const mirror96 = readFileSync(join(root, 'db', 'sql', '99996_durable_job_circuit_settings.sql'), 'utf8');

// One queue per run: suites share the database and run in parallel.
const queue = `test_${randomUUID().replaceAll('-', '').slice(0, 12)}`;

describe('durable job engine (99995)', () => {
  let db: DbService;
  let workerA: DurableJobsService;
  let workerB: DurableJobsService;

  const rows = async (): Promise<Array<Record<string, unknown>>> => {
    const c = await superDb();
    try {
      return (await c.query('SELECT * FROM durable_jobs WHERE queue = $1 ORDER BY created_at', [queue])).rows;
    } finally { await c.end(); }
  };
  /** Fixture-only direct write past the guard trigger (expire a lease, make a retry due, clean up). */
  const force = async (sql: string, params: unknown[] = []): Promise<void> => {
    const c = await superDb();
    try {
      await c.query('BEGIN');
      await c.query(`SET LOCAL session_replication_role = 'replica'`);
      await c.query(sql, params);
      await c.query('COMMIT');
    } finally { await c.end(); }
  };

  beforeAll(() => {
    db = new DbService(testConfig());
    workerA = new DurableJobsService(new DbCallService(db), testConfig());
    workerB = new DurableJobsService(new DbCallService(db), testConfig());
  });
  afterAll(async () => {
    await force('DELETE FROM durable_jobs WHERE queue = $1', [queue]);
    await force('DELETE FROM durable_job_circuits WHERE queue = $1', [queue]);
    await db.onModuleDestroy();
  });

  it('migrations and mirrors are byte-identical and the loop is registered', () => {
    expect(mirror).toBe(migration);
    expect(mirror96).toBe(migration96);
    expect(migration).toContain('FOR UPDATE SKIP LOCKED');
    expect(migration96).toContain('durable_job_circuits');
    expect(migration96).toContain('jobs.durable');
    expect(JOB_REGISTRY_CODES).toContain('durable_jobs');
  });

  it('settings read answers the full knob set with the loop state', async () => {
    const cfg = await workerA.refreshSettings();
    expect(cfg.concurrency).toBeGreaterThanOrEqual(1);
    expect(cfg.poll_ms).toBeGreaterThanOrEqual(100);
    expect(cfg.lease_seconds).toBeGreaterThanOrEqual(5);
    expect(cfg.retention_days).toBeGreaterThanOrEqual(1);
    expect(cfg.circuit.failure_threshold).toBeGreaterThanOrEqual(1);
    expect(typeof cfg.loop_on).toBe('boolean');
    expect(typeof cfg.enabled).toBe('boolean');
  });

  it('idempotent enqueue: the same key creates one row and returns it twice', async () => {
    const first = await workerA.enqueue({ queue, kind: 'test.idem', payload: { n: 1 }, idempotencyKey: 'k1' });
    const second = await workerB.enqueue({ queue, kind: 'test.idem', payload: { n: 2 }, idempotencyKey: 'k1' });
    expect(first.deduplicated).toBe(false);
    expect(second.deduplicated).toBe(true);
    expect(second.id).toBe(first.id);
    expect((await rows()).filter((r) => r.idempotency_key === 'k1')).toHaveLength(1);
  });

  it('two workers drain one queue with no job executed twice', async () => {
    const executed: string[] = [];
    const handler = async (job: { id: string }): Promise<{ ok: boolean }> => {
      await new Promise((r) => setTimeout(r, 5));
      executed.push(job.id);
      return { ok: true };
    };
    workerA.register('test.work', handler);
    workerB.register('test.work', handler);
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) {
      const j = await workerA.enqueue({ queue, kind: 'test.work', payload: { i }, idempotencyKey: `work-${i}` });
      ids.push(j.id);
    }
    // Both workers claim concurrently until the queue is empty.
    for (let round = 0; round < 10; round++) {
      const [a, b] = await Promise.all([workerA.processOnce(queue, 4), workerB.processOnce(queue, 4)]);
      if (a.claimed + b.claimed === 0) break;
    }
    expect(executed.sort()).toEqual(ids.sort());
    expect(new Set(executed).size).toBe(20);
    const done = (await rows()).filter((r) => r.kind === 'test.work');
    expect(done.every((r) => r.status === 'succeeded' && r.attempts === 1)).toBe(true);
  });

  it('restart recovery: an expired lease is reclaimed, the stale worker is fenced out', async () => {
    workerA.register('test.crash', async () => ({ recovered: true }));
    workerB.register('test.crash', async () => ({ recovered: true }));
    const job = await workerA.enqueue({ queue, kind: 'test.crash', idempotencyKey: 'crash-1' });
    // Worker A claims and "dies": no complete, the lease expires.
    const claimed = await workerA.claim(queue, 1);
    const mine = claimed.find((j) => j.id === job.id);
    expect(mine).toBeDefined();
    expect(await workerA.heartbeat(mine!)).toBe(true);
    await force(`UPDATE durable_jobs SET lease_expires_at = now() - interval '1 second' WHERE id = $1`, [job.id]);
    // A fresh worker recovers and completes it exactly once.
    const pass = await workerB.processOnce(queue, 4);
    expect(pass.succeeded).toBeGreaterThanOrEqual(1);
    const row = (await rows()).find((r) => r.id === job.id);
    expect(row?.status).toBe('succeeded');
    expect(row?.attempts).toBe(2);
    // The stale claim token can neither complete nor fail the job now.
    expect(await workerA.complete(mine!, { late: true })).toBe(false);
    expect((await workerA.fail(mine!, new Error('late failure'))).applied).toBe(false);
    expect((await rows()).find((r) => r.id === job.id)?.status).toBe('succeeded');
  });

  it('retry with backoff, then the dead letter, then admin requeue', async () => {
    let calls = 0;
    const flaky = async (): Promise<never> => { calls += 1; throw new Error('boom'); };
    workerA.register('test.flaky', flaky);
    const job = await workerA.enqueue({ queue, kind: 'test.flaky', idempotencyKey: 'flaky-1', maxAttempts: 2 });
    const first = await workerA.processOnce(queue, 4);
    expect(first.failed).toBe(1);
    let row = (await rows()).find((r) => r.id === job.id);
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(1);
    expect(new Date(row?.run_at as string).getTime()).toBeGreaterThan(Date.now());
    // Make the retry due; the second failure exhausts the attempts.
    await force(`UPDATE durable_jobs SET run_at = now() WHERE id = $1`, [job.id]);
    const second = await workerA.processOnce(queue, 4);
    expect(second.dead).toBe(1);
    expect(calls).toBe(2);
    row = (await rows()).find((r) => r.id === job.id);
    expect(row?.status).toBe('dead');
    expect(row?.dead_at).not.toBeNull();
    expect(String(row?.last_error)).toContain('boom');

    // The bootstrap System Admin sees and requeues the dead letter.
    const c = await superDb();
    let adminId: string;
    try {
      adminId = (await c.query(
        `SELECT id::text AS id FROM users WHERE email = 'bootstrap.admin@example.test'`)).rows[0].id;
    } finally { await c.end(); }
    const dead = await workerA.deadList(adminId, 50) as Array<{ id: string }>;
    expect(dead.some((d) => d.id === job.id)).toBe(true);
    expect((await workerA.requeueDead(adminId, job.id, 'test requeue after fix')).applied).toBe(true);
    row = (await rows()).find((r) => r.id === job.id);
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(0);
  });

  it('a non-retryable failure dead-letters on the first attempt', async () => {
    workerA.register('test.fatal', async () => { throw new NonRetryableJobError('bad payload'); });
    const job = await workerA.enqueue({ queue, kind: 'test.fatal', idempotencyKey: 'fatal-1', maxAttempts: 5 });
    const pass = await workerA.processOnce(queue, 4);
    expect(pass.dead).toBe(1);
    const row = (await rows()).find((r) => r.id === job.id);
    expect(row?.status).toBe('dead');
    expect(row?.attempts).toBe(1);
  });

  it('circuit breaker opens after the threshold, skips without burning attempts, probes and closes', async () => {
    let failing = true;
    const handler = async (): Promise<{ ok: boolean }> => {
      if (failing) throw new NonRetryableJobError('downstream down');
      return { ok: true };
    };
    workerA.register('test.circuit', handler);
    const threshold = (await workerA.refreshSettings()).circuit.failure_threshold;
    for (let i = 0; i < threshold; i++) {
      await workerA.enqueue({ queue, kind: 'test.circuit', idempotencyKey: `circuit-${i}`, maxAttempts: 1 });
    }
    for (let round = 0; round < 10; round++) {
      const pass = await workerA.processOnce(queue, 4);
      if (pass.claimed === 0) break;
    }
    const c = await superDb();
    try {
      const circuit = (await c.query(
        'SELECT state, consecutive_failures FROM durable_job_circuits WHERE queue = $1 AND kind = $2',
        [queue, 'test.circuit'])).rows[0];
      expect(circuit.state).toBe('open');
      expect(circuit.consecutive_failures).toBeGreaterThanOrEqual(threshold);
    } finally { await c.end(); }
    // Open circuit: the next job is not claimed and burns no attempt.
    const held = await workerA.enqueue({ queue, kind: 'test.circuit', idempotencyKey: 'circuit-held', maxAttempts: 3 });
    const skipped = await workerA.processOnce(queue, 4);
    expect(skipped.claimed).toBe(0);
    let row = (await rows()).find((r) => r.id === held.id);
    expect(row?.status).toBe('pending');
    expect(row?.attempts).toBe(0);
    // Cooldown elapsed: one half-open probe runs, succeeds and closes it.
    await force(`UPDATE durable_job_circuits SET opened_at = now() - interval '1 day'
                  WHERE queue = $1 AND kind = 'test.circuit'`, [queue]);
    failing = false;
    const probe = await workerA.processOnce(queue, 4);
    expect(probe.succeeded).toBe(1);
    row = (await rows()).find((r) => r.id === held.id);
    expect(row?.status).toBe('succeeded');
    const c2 = await superDb();
    try {
      const circuit = (await c2.query(
        'SELECT state, consecutive_failures FROM durable_job_circuits WHERE queue = $1 AND kind = $2',
        [queue, 'test.circuit'])).rows[0];
      expect(circuit.state).toBe('closed');
      expect(circuit.consecutive_failures).toBe(0);
    } finally { await c2.end(); }
  });

  it('stats count the queue by status', async () => {
    const stats = await workerA.stats();
    const mine = stats.filter((s) => s.queue === queue);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.reduce((n, s) => n + Number(s.count), 0)).toBe((await rows()).length);
  });
});
