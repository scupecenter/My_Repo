import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbCallService } from '../src/db/db-call.service';
import { DbService } from '../src/db/db.service';
import { DurableJobsService, NonRetryableJobError } from '../src/jobs/durable-jobs.service';
import { loggedIn, makeUser, startApp, superDb, testConfig } from './helpers';
import { addAssignment, plainAdmin, type Actor } from './wf-helpers';

/**
 * E2E Business Simulation: one complete lifecycle on synthetic data only,
 * through the real doors, in the required API suite (no production data,
 * no .env edit, no code change at activation time):
 *
 *   1. Cold Start   - the throw-away database is built from every migration
 *                     by global-setup, the first System Admin is bootstrapped
 *                     as the installer does, and sign-in + step-up happen
 *                     through the same doors the UI uses.
 *   2. Activation   - the Automation Control Tower is switched on and the
 *                     silent-failure monitor loop is enabled from the
 *                     settings doors (reason + audit), and an alert rule is
 *                     created and test-fired from its settings door.
 *   3. Business     - a department and a synthetic member are created, an
 *                     announcement is sent to the department, the member
 *                     answers it, and the audit trail records the send.
 *   4. Failure      - a connector-sync durable job fails, is retried with
 *                     backoff and then succeeds; a second job dead-letters,
 *                     is listed for the admin, requeued with a reason
 *                     (compensation) and then succeeds; the silent-failure
 *                     scan is run from the tower door as the alert path.
 *   5. Honesty      - the simulation never claims a connector ready: the
 *                     acceptance evidence file still lists every connector
 *                     not_ready until its owner records real evidence.
 *
 * Settings switched here are restored, the alert rule is deleted and the
 * simulation queue rows are removed, so parallel suites see no residue.
 */
const tag = randomUUID().replaceAll('-', '').slice(0, 10);
const queue = `simulation_${tag}`;
const ruleCode = `simulation-idle-${tag}`;

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let jobsDb: DbService;
let worker: DurableJobsService;
let originalTowerSettings: Record<string, unknown> | undefined;
let ruleId: string | undefined;

const force = async (sql: string, params: unknown[] = []): Promise<void> => {
  await db.query('BEGIN');
  try {
    await db.query(`SET LOCAL session_replication_role = 'replica'`);
    await db.query(sql, params);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // The tower read door checks the admin.settings module grant itself;
  // System Admin alone passes the write doors but not that read.
  await addAssignment(db, admin.user.id, {
    level: 'admin', regions: null, modules: null,
    grants: [['admin.settings', 'view'], ['admin.settings', 'edit']],
  });
  jobsDb = new DbService(testConfig());
  worker = new DurableJobsService(new DbCallService(jobsDb), testConfig());
});

afterAll(async () => {
  if (ruleId) {
    await admin.api.call('delete', `/settings/alert-rules/${ruleId}`, { reason: 'Business simulation cleanup' });
  }
  if (originalTowerSettings) {
    const rest = { ...originalTowerSettings };
    delete rest.engines;
    await admin.api.stepUp(admin.user.password);
    await admin.api.call('put', '/settings/automation-tower/settings', {
      reason: 'Business simulation restore',
      settings: rest,
    });
  }
  await force('DELETE FROM durable_jobs WHERE queue = $1', [queue]);
  await force('DELETE FROM durable_job_circuits WHERE queue = $1', [queue]);
  await jobsDb.onModuleDestroy();
  await db.end();
  await app.close();
});


/** Tower read with the same bounded 403 retry loggedIn uses: a parallel
 * suite can hold the new-device gate on for a few seconds. */
async function getTower() {
  let res = await admin.api.call('get', '/settings/automation-tower');
  for (let attempt = 0; res.status === 403 && attempt < 5; attempt++) {
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    res = await admin.api.call('get', '/settings/automation-tower');
  }
  return res;
}

describe('E2E business simulation (synthetic lifecycle, real doors)', () => {
  it('1. cold start: installer bootstrap admin signs in and reads the tower', async () => {
    expect(admin.user.email.endsWith('@example.test')).toBe(true);
    const tower = await getTower();
    expect(tower.status).toBe(200);
    originalTowerSettings = tower.body.settings as Record<string, unknown>;
    const codes = (tower.body.jobs as Array<{ code: string }>).map((j) => j.code);
    expect(codes).toContain('silent_failure_monitor');
    expect(codes).toContain('durable_jobs');
    expect(Array.isArray(tower.body.connectors)).toBe(true);
    expect(tower.body.summary.jobs_total).toBe(codes.length);
    expect(['ok', 'degraded', 'disabled']).toContain(tower.body.health);
  });

  it('2. activation from the settings doors: tower on, monitor loop on, alert rule test-fired', async () => {
    await admin.api.stepUp(admin.user.password);
    const saved = await admin.api.call('put', '/settings/automation-tower/settings', {
      reason: 'Business simulation activation',
      settings: { enabled: true, silent_enabled: true, notify_admins: true },
    });
    expect(saved.status).toBe(200);

    // The registry door is version-checked; a parallel suite may save first.
    let toggled = 0;
    for (let attempt = 0; attempt < 5 && toggled !== 200 && toggled !== 201; attempt++) {
      const res = await admin.api.call('post', '/settings/automation-tower/jobs/toggle', {
        reason: 'Business simulation activation',
        code: 'silent_failure_monitor',
        is_active: true,
      });
      toggled = res.status;
      if (toggled !== 200 && toggled !== 201) await new Promise((r) => setTimeout(r, 200 * (attempt + 1)));
    }
    expect([200, 201]).toContain(toggled);

    const tower = await getTower();
    expect(tower.status).toBe(200);
    expect(tower.body.settings.enabled).toBe(true);
    const monitor = (tower.body.jobs as Array<{ code: string; is_active: boolean; retryable: boolean }>)
      .find((j) => j.code === 'silent_failure_monitor');
    expect(monitor?.is_active).toBe(true);
    expect(monitor?.retryable).toBe(true);

    const created = await admin.api.call('post', '/settings/alert-rules', {
      code: ruleCode,
      kind: 'record_idle',
      params: { register_key: 'issues', state: 'open', days: 30 },
      audience: { type: 'system_admin' },
      title_en: 'Simulation issue idle {{days}} days',
      title_ar: 'بلاغ محاكاة خامد {{days}} يوم',
      body_en: 'Record {{record}} has been in {{state}} for {{days}} days.',
      body_ar: 'السجل {{record}} في حالة {{state}} منذ {{days}} يوم.',
      link: '/registers/issues',
      enabled: true,
      reason: 'Business simulation activation',
    });
    expect(created.status).toBe(201);
    ruleId = created.body.id as string;

    const tested = await admin.api.call('post', `/settings/alert-rules/${ruleId}/test-alert`, {
      reason: 'Business simulation alert check',
    });
    expect(tested.status).toBe(200);
    expect(['ok', 'blocked', 'failed']).toContain(tested.body.test_status);
  });

  it('3. business cycle: announcement sent, answered, audited', async () => {
    const dept = (await db.query(
      'INSERT INTO departments (code, name_en) VALUES ($1, $2) RETURNING id',
      [`SIM${tag}`.slice(0, 20).toUpperCase(), 'Simulation Ops'],
    )).rows[0].id as string;
    const member = await makeUser(db, { assigned: true });
    await db.query('UPDATE users SET department_id = $1 WHERE id = $2', [dept, member.id]);
    const memberApi = await loggedIn(app, member);

    const sent = await admin.api.call('post', '/announcements', {
      title: 'Simulation drill',
      body: 'Synthetic business simulation announcement.',
      audience: { department_ids: [dept] },
    });
    expect(sent.status).toBe(201);
    expect(sent.body.recipient_count).toBe(1);

    const pending = await memberApi.call('get', '/me/announcements/pending');
    expect((pending.body.items as Array<{ id: string }>).map((x) => x.id)).toContain(sent.body.id);

    const answered = await memberApi.call('post', `/announcements/${sent.body.id}/respond`, { decision: 'agree' });
    expect(answered.status).toBe(204);
    const after = await memberApi.call('get', '/me/announcements/pending');
    expect((after.body.items as Array<{ id: string }>).map((x) => x.id)).not.toContain(sent.body.id);

    const audit = await db.query(
      `SELECT actor_id FROM audit_log WHERE action = 'announcement_sent' AND entity_id = $1`,
      [sent.body.id],
    );
    expect(audit.rows[0]?.actor_id).toBe(admin.user.id);
  });

  it('4. connector/job failure: retry with backoff, dead letter, compensation requeue, alert scan', async () => {
    // A connector sync that is down on the first attempt and back on retry.
    let syncCalls = 0;
    worker.register('simulation.connector_sync', async () => {
      syncCalls += 1;
      if (syncCalls === 1) throw new Error('connector unavailable (simulation)');
      return { synced: true };
    });
    const sync = await worker.enqueue({
      queue, kind: 'simulation.connector_sync', payload: { simulation: tag },
      idempotencyKey: `sync-${tag}`, maxAttempts: 3,
    });
    const first = await worker.processOnce(queue, 4);
    expect(first.failed).toBe(1);
    let row = (await db.query('SELECT status, attempts, run_at, last_error FROM durable_jobs WHERE id = $1', [sync.id])).rows[0];
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(new Date(row.run_at as string).getTime()).toBeGreaterThan(Date.now());
    expect(String(row.last_error)).toContain('connector unavailable');

    await force('UPDATE durable_jobs SET run_at = now() WHERE id = $1', [sync.id]);
    const second = await worker.processOnce(queue, 4);
    expect(second.succeeded).toBe(1);
    row = (await db.query('SELECT status, attempts FROM durable_jobs WHERE id = $1', [sync.id])).rows[0];
    expect(row.status).toBe('succeeded');
    expect(row.attempts).toBe(2);

    // A poison job dead-letters; the admin compensates by requeue with a
    // reason after the cause is fixed, and the same job then succeeds.
    let poisoned = true;
    worker.register('simulation.compensate', async () => {
      if (poisoned) throw new NonRetryableJobError('bad payload (simulation)');
      return { compensated: true };
    });
    const dead = await worker.enqueue({
      queue, kind: 'simulation.compensate', idempotencyKey: `dead-${tag}`, maxAttempts: 3,
    });
    const deadPass = await worker.processOnce(queue, 4);
    expect(deadPass.dead).toBe(1);
    const deadList = await worker.deadList(admin.user.id, 50) as Array<{ id: string }>;
    expect(deadList.some((d) => d.id === dead.id)).toBe(true);

    poisoned = false;
    expect((await worker.requeueDead(admin.user.id, dead.id, 'Business simulation compensation')).applied).toBe(true);
    const compensated = await worker.processOnce(queue, 4);
    expect(compensated.succeeded).toBe(1);
    row = (await db.query('SELECT status FROM durable_jobs WHERE id = $1', [dead.id])).rows[0];
    expect(row.status).toBe('succeeded');

    // The alert path: run the silent-failure scan from the tower door and
    // read the tower back; the retry itself is audited.
    let scan = await admin.api.call('post', '/settings/automation-tower/silent-scan', {
      reason: 'Business simulation alert scan',
    });
    for (let attempt = 0; scan.body?.ok !== true && attempt < 3; attempt++) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      scan = await admin.api.call('post', '/settings/automation-tower/silent-scan', {
        reason: 'Business simulation alert scan',
      });
    }
    expect([200, 201]).toContain(scan.status);
    expect(scan.body.code).toBe('silent_failure_monitor');
    const lastRun = await db.query(
      `SELECT outcome, error FROM job_runs WHERE name = 'silent_failure_monitor' ORDER BY started_at DESC LIMIT 1`);
    expect(scan.body.ok, JSON.stringify({ scan: scan.body, lastRun: lastRun.rows[0] })).toBe(true);
    const audit = await db.query(
      `SELECT count(*)::int AS n FROM audit_log
        WHERE action = 'automation_tower_retry' AND entity_id = 'silent_failure_monitor'
          AND reason = 'Business simulation alert scan'`,
    );
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);

    const tower = await getTower();
    expect(tower.status).toBe(200);
    expect(tower.body.silent_alerts).toMatchObject({ open: expect.any(Number) });
    expect(Array.isArray(tower.body.silent_alerts.items)).toBe(true);
  });

  it('5. honesty: the simulation claims no connector ready without recorded evidence', () => {
    const root = join(__dirname, '..', '..', '..');
    const evidence = JSON.parse(
      readFileSync(join(root, 'docs', 'acceptance', 'connector-acceptance.json'), 'utf8'),
    ) as { connectors: Array<{ id: string; status: string }> };
    expect(evidence.connectors.length).toBe(14);
    expect(evidence.connectors.every((c) => c.status === 'not_ready')).toBe(true);
  });
});
