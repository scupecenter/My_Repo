import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** DB-10 / G-D11: GET /dashboard/sla gives count, within max percent and over max per step and region, needs the dashboard view and writes nothing. */
let app: NestExpressApplication;
let db: PgClient;
let dash: Actor;
let none: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  dash = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
  none = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('SLA statistics (DB-10)', () => {
  it('answers the three splits with consistent numbers and refuses a caller without the dashboard', async () => {
    const before = (await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c;
    const res = await dash.api.call('get', '/dashboard/sla');
    expect(res.status).toBe(200);
    const b = res.body as { rules: { green_from_pct: number; amber_from_pct: number }; steps: Row[]; contractors: Row[]; regions: Row[] };
    type Row = { count: number; within: number; over: number; within_pct: number | null; colour: string | null };
    expect(b.rules).toEqual({ green_from_pct: 90, amber_from_pct: 70 });
    for (const r of [...b.steps, ...b.regions, ...b.contractors]) {
      expect(r.within + r.over).toBe(r.count);
      if (r.within_pct !== null) expect(['green', 'amber', 'red']).toContain(r.colour);
    }
    expect((await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c).toBe(before);
    expect((await none.api.call('get', '/dashboard/sla')).status).toBe(403);
  });
});
