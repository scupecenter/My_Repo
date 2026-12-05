import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** DB-05 / PX-06: GET /dashboard/exceptions lists exceptions only with a base and a percent, needs the dashboard view, and writes nothing. */
let app: NestExpressApplication;
let db: PgClient;
let dash: Actor;
let none: Actor;
const tag = `EX${Date.now() % 100000}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await plainAdmin(app, db);
  dash = await actor(app, db, { level: 'view', grants: G('dashboard', 'view'), regions: [1], modules: null });
  none = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, overall_status, updated_at)
     SELECT $1, 'exceptions test', 1, id, 'on_hold', now() FROM workflow_definitions WHERE version = 1`, [`${tag}-S1`]);
});
afterAll(async () => {
  await db.query(`DELETE FROM sites WHERE site_code LIKE $1`, [`${tag}-%`]);
  await db.end();
  await app.close();
});

describe('exceptions and alerts (DB-05)', () => {
  it('lists the on hold row with its base and percent, only rows with a count, and refuses a caller without the dashboard', async () => {
    const before = (await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c;
    const res = await dash.api.call('get', '/dashboard/exceptions');
    expect(res.status).toBe(200);
    const b = res.body as { rules: { expiry_days: number; aged_days: number }; items: { key: string; base: number; count: number; pct: number | null; link: string }[] };
    expect(b.rules).toEqual({ expiry_days: 30, aged_days: 30 });
    const hold = b.items.find((i) => i.key === 'sites_on_hold');
    expect(hold && hold.count >= 1 && hold.base >= hold.count).toBe(true);
    expect(hold?.link).toBe('/sites?overall_status=on_hold');
    expect(b.items.every((i) => i.count > 0)).toBe(true);
    expect((await db.query('SELECT count(*)::int AS c FROM audit_log')).rows[0].c).toBe(before);
    expect((await none.api.call('get', '/dashboard/exceptions')).status).toBe(403);
  });
});
