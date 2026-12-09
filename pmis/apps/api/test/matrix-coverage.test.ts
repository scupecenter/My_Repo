import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

// 9518: the scheduled-producer doors refuse a session without their signed job context; run the call as that job, then clear it.
const jobQuery = async (job: string, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', $1, false)`, [job]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};


/** Contract 0.15.94: GET /matrix/coverage is read only, admin only, and its counts are consistent. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('GET /matrix/coverage', () => {
  it('a caller without admin.matrix is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await a.api.call('get', '/matrix/coverage');
    expect(r.status).toBe(403);
  });

  it('refuses a bad workflow_version and an unknown one', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('get', '/matrix/coverage?workflow_version=abc')).status).toBe(422);
    expect((await api.call('get', '/matrix/coverage?workflow_version=999999')).status).toBe(404);
  });

  it('a System Admin gets every region and both levels per row, the summary adds up', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/matrix/coverage');
    expect(r.status).toBe(200);
    const b = r.body;
    // recomputed from the live data: another suite on the shared database may add a region
    expect(b.regions.length).toBe((await db.query('SELECT count(*)::int AS n FROM regions')).rows[0].n);
    let cells = 0;
    const by: Record<string, number> = { ok: 0, empty: 0, no_active_holder: 0 };
    for (const row of b.rows) {
      expect(row.cells.length).toBe(b.regions.length * 2);
      expect(row.gaps).toBe(row.cells.filter((c: { status: string }) => c.status !== 'ok').length);
      for (const c of row.cells) {
        cells += 1;
        by[c.status] = (by[c.status] ?? 0) + 1;
        if (c.status === 'empty') expect(c.assignees === 0).toBe(true);
        if (c.status === 'ok') expect(c.holders).toBeGreaterThan(0);
        if (c.source === 'none') expect(c.assignees).toBe(0);
      }
    }
    expect(b.summary).toEqual({ cells, ok: by.ok, empty: by.empty, no_active_holder: by.no_active_holder });
  });
  it('lists the modules with registers and no permission grant, and the daily notice tells each System Admin once per module', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/matrix/coverage');
    expect(r.status).toBe(200);
    const listed = r.body.modules_without_grants as { module_key: string; name_en: string; registers: { register_key: string }[] }[];
    expect(Array.isArray(listed)).toBe(true);
    for (const m of listed) {
      expect(m.registers.length).toBeGreaterThan(0);
      const g = await db.query('SELECT count(*)::int AS n FROM permission_grants WHERE module_key = $1', [m.module_key]);
      expect(g.rows[0].n).toBe(0);
    }
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const grants = await db.query('SELECT count(*)::int AS n FROM permission_grants');
    await jobQuery('module_no_grants', 'SELECT modules_no_grants_notify()');
    const again = await jobQuery('module_no_grants', 'SELECT modules_no_grants_notify() AS n');
    expect(again.rows[0].n).toBe(0);
    const dup = await db.query(`SELECT count(*)::int AS n FROM (SELECT user_id, module_key FROM notifications WHERE kind = 'module_no_grants' GROUP BY 1, 2 HAVING count(*) > 1) x`);
    expect(dup.rows[0].n).toBe(0);
    expect((await db.query('SELECT count(*)::int AS n FROM permission_grants')).rows[0].n).toBe(grants.rows[0].n);
    await db.query('ROLLBACK');
  });
});
