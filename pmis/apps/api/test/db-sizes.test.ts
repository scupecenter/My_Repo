import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, delegate, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** GET /settings/system-health/db-sizes (migration 0914): read only, System Admin only. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let delegateAll: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['settings', 'edit']]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('database sizes (0914)', () => {
  it('gives a System Admin the database size and at most 20 tables, largest first', async () => {
    const r = await admin.api.call('get', '/settings/system-health/db-sizes');
    expect(r.status).toBe(200);
    const b = r.body as { database_bytes: number; tables: { name: string; total_bytes: number; approx_rows: number }[] };
    expect(b.database_bytes).toBeGreaterThan(0);
    expect(b.tables.length).toBeGreaterThan(0);
    expect(b.tables.length).toBeLessThanOrEqual(20);
    for (let i = 1; i < b.tables.length; i++) expect(b.tables[i - 1]!.total_bytes).toBeGreaterThanOrEqual(b.tables[i]!.total_bytes);
    expect(b.tables[0]).toEqual({ name: expect.any(String), total_bytes: expect.any(Number), approx_rows: expect.any(Number) });
  });

  it('refuses everyone else (a delegate included) and a signed-out caller, and changes nothing', async () => {
    for (const who of [plain, delegateAll]) expect((await who.api.call('get', '/settings/system-health/db-sizes')).status).toBe(403);
    expect((await new Api(app).raw('get', '/settings/system-health/db-sizes')).status).toBe(401);
    const { rows } = await db.query(`SELECT has_function_privilege('public', 'admin_db_sizes()', 'EXECUTE') AS pub`);
    expect(rows[0].pub).toBe(false);
  });
});
