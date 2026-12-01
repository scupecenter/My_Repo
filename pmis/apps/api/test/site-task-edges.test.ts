import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * ENG-11 (contract 0.15.1450): GET /sites/{id}/task-edges, the dependency edges between the tasks of a site, read only. An edge shows when both tasks
 * exist on the site and none is na or skipped; a missing or unknown site is 404. The call changes nothing.
 */
const TAG = `E11${randomBytes(3).toString('hex').toUpperCase()}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('GET /sites/{id}/task-edges', () => {
  it('returns an edge only when both tasks are on the site and live, and writes nothing', async () => {
    const s = await makeSite(db, 6, { prefix: TAG });
    const e = (await db.query(`SELECT pd.code AS p, td.code AS t FROM task_predecessors tp
      JOIN task_definitions td ON td.id = tp.task_def_id JOIN task_definitions pd ON pd.id = tp.predecessor_id
      JOIN workflow_definitions wd ON wd.id = td.workflow_id WHERE wd.version = 1 ORDER BY td.code, pd.code LIMIT 1`)).rows[0] as { p: string; t: string } | undefined;
    expect(e).toBeDefined();
    await makeTask(db, s, e!.p, 'approved', { actualDate: '2026-11-01' });
    await makeTask(db, s, e!.t, 'open', {});
    const before = (await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n as number;
    const r = await admin.api.call('get', `/sites/${s.id}/task-edges`);
    expect(r.status).toBe(200);
    expect(r.body.edges).toContainEqual({ from: e!.p, to: e!.t });
    expect((await db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n as number).toBe(before);
    await db.query(`UPDATE task_instances SET state = 'na' WHERE site_id = $1::uuid`, [s.id]);
    const na = await admin.api.call('get', `/sites/${s.id}/task-edges`);
    expect(na.body.edges).toEqual([]);
  });
  it('is 404 for an unknown site and for a bad id', async () => {
    expect((await admin.api.call('get', '/sites/00000000-0000-4000-8000-000000000000/task-edges')).status).toBe(404);
    expect((await admin.api.call('get', '/sites/not-a-uuid/task-edges')).status).toBe(404);
  });
});
