import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OpsLimitsService } from '../src/ops/ops-limits.service';
import { limit, resetLimits } from '../src/common/ops-limits';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * SET-DEEP-12A (migration 1251): the failed-jobs lookback of the admin alerts strip is the operational limit `jobs.alert_lookback_hours`
 * (default 24, range 1 to 168, group system). The catalogue row exists, a saved value is honoured by SQL and the cache, and the strip's
 * failed-jobs list follows the saved window. The suite always puts the setting back and removes its job run.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const REASON = 'SET-DEEP-12A test';
const JOB = 'alert_lookback_test';

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.query('BEGIN');
  try {
    await db.query(`SET LOCAL session_replication_role = replica`);
    await db.query(`DELETE FROM job_runs WHERE name = $1`, [JOB]);
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_by = NULL, updated_at = now() WHERE key = 'ops.limits'`);
  await db.end();
  await app.close();
  resetLimits();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const readOps = () => admin.api.call('get', '/settings/ops-limits');
const putOps = (body: unknown, tag?: string) => admin.api.call('put', '/settings/ops-limits', body, tag === undefined ? {} : { 'If-Match': tag });
const strip = () => admin.api.call('get', '/dashboard/alerts-strip');
const reset = async () => {
  await db.query(`UPDATE settings SET value = '{}'::jsonb, updated_at = now() WHERE key = 'ops.limits'`);
  await app.get(OpsLimitsService).refresh();
};

describe('jobs.alert_lookback_hours (SET-DEEP-12A, migration 1251)', () => {
  it('is in the catalogue with the old number, and SQL agrees', async () => {
    await reset();
    const r = await readOps();
    expect(r.status).toBe(200);
    const item = (r.body.items as { key: string; default: number; value: number; is_default: boolean; min: number; max: number; group: string; unit: string }[]).find((i) => i.key === 'jobs.alert_lookback_hours');
    expect(item).toMatchObject({ default: 24, value: 24, is_default: true, min: 1, max: 168, group: 'system', unit: 'hours' });
    expect((await q<{ v: number }>(db, `SELECT ops_limit('jobs.alert_lookback_hours') AS v`))[0]!.v).toBe(24);
    expect(limit('jobs.alert_lookback_hours')).toBe(24);
  });

  it('is range-checked like every operational limit', async () => {
    await reset();
    const tag = etag(await readOps());
    expect((await putOps({ values: { 'jobs.alert_lookback_hours': 0 }, reason: REASON }, tag)).status).toBe(422);
    expect((await putOps({ values: { 'jobs.alert_lookback_hours': 169 }, reason: REASON }, tag)).status).toBe(422);
  });

  it('the alerts strip follows the saved lookback window', async () => {
    await reset();
    await db.query(`INSERT INTO job_runs (name, started_at, finished_at, outcome, error) VALUES ($1, now() - interval '2 hours', now() - interval '2 hours', 'failed', 'lookback test failure')`, [JOB]);

    const wide = await strip();
    expect(wide.status).toBe(200);
    const wideJobs = wide.body.failed_jobs as { count: number; names: string[] };
    // the name list is capped at five, so the count is the load-bearing check; the name shows when the list is short
    if (wideJobs.count <= 5) expect(wideJobs.names).toContain(JOB);

    const saved = await putOps({ values: { 'jobs.alert_lookback_hours': 1 }, reason: REASON }, etag(await readOps()));
    expect(saved.status).toBe(200);
    await app.get(OpsLimitsService).refresh();
    expect(limit('jobs.alert_lookback_hours')).toBe(1);
    const narrow = await strip();
    expect(narrow.status).toBe(200);
    const narrowJobs = narrow.body.failed_jobs as { count: number; names: string[] };
    expect(narrowJobs.names).not.toContain(JOB);
    expect(narrowJobs.count).toBeLessThan(wideJobs.count);

    await reset();
    const wideAgain = await strip();
    const againJobs = wideAgain.body.failed_jobs as { count: number; names: string[] };
    expect(againJobs.count).toBeGreaterThan(narrowJobs.count);
  });
});
