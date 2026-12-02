import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/** N-137 (migrations 2790 and 2791): the delay risk setting is off by default, guarded, audited, and the score only appears once it is on. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770203)');
  await db.query("DELETE FROM settings WHERE key = 'dashboard.delay_risk'");
});
afterEach(async () => {
  await db.query("DELETE FROM settings WHERE key = 'dashboard.delay_risk'");
  await db.query('SELECT pg_advisory_unlock(770203)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const SET = '/settings/dashboard/delay-risk';
const rule = (weight: number) => ({ enabled: true, weight, days: 14, full_at: 3 });
const BODY = (over: Record<string, unknown> = {}) => ({
  reason: 'Turn the delay risk on', enabled: true, amber_from: 30, red_from: 60,
  rules: { milestone_open_tasks: rule(35), repeated_snags: rule(25), slow_approvals: rule(20), late_warehouse_issue: rule(20) }, ...over,
});

describe('delay risk', () => {
  it('is off by default with the default weights, and the list is empty', async () => {
    const r = await admin.api.call('get', SET);
    expect(r.status).toBe(200);
    expect(r.body.enabled).toBe(false);
    expect(r.body.version).toBe(0);
    expect(r.body.rules.map((x: { code: string; weight: number }) => [x.code, x.weight])).toEqual([
      ['milestone_open_tasks', 35], ['repeated_snags', 25], ['slow_approvals', 20], ['late_warehouse_issue', 20],
    ]);
    const l = await admin.api.call('get', '/dashboard/delay-risk');
    expect(l.body).toEqual({ enabled: false, summary: { green: 0, amber: 0, red: 0 }, items: [] });
  });

  it('saves with a reason and If-Match, audits it, and refuses non-admins, stale versions and bad values', async () => {
    expect((await plain.api.call('put', SET, BODY(), { 'If-Match': '"0"' })).status).toBe(403);
    expect((await admin.api.call('put', SET, BODY())).status).toBe(428);
    expect((await admin.api.call('put', SET, BODY(), { 'If-Match': '"9"' })).status).toBe(412);
    const bad = await admin.api.call('put', SET, BODY({ amber_from: 70 }), { 'If-Match': '"0"' });
    expect(bad.status).toBe(422);
    const ok = await admin.api.call('put', SET, BODY(), { 'If-Match': '"0"' });
    expect(ok.status).toBe(200);
    expect(ok.body.enabled).toBe(true);
    const a = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'delay_risk_update'");
    expect(a.rows[0].n).toBeGreaterThan(0);
  });

  it('scores every visible site between 0 and 100 with four parts once it is on', async () => {
    await admin.api.call('put', SET, BODY(), { 'If-Match': '"0"' });
    const l = await admin.api.call('get', '/dashboard/delay-risk?limit=50');
    expect(l.status).toBe(200);
    expect(l.body.enabled).toBe(true);
    for (const s of l.body.items as { score: number; band: string; parts: unknown[] }[]) {
      expect(s.score).toBeGreaterThanOrEqual(0);
      expect(s.score).toBeLessThanOrEqual(100);
      expect(['green', 'amber', 'red']).toContain(s.band);
      expect(s.parts).toHaveLength(4);
    }
  });
});
