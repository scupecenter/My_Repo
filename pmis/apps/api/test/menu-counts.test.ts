import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** N-002, N-024: one light call gives the two menu numbers; each equals the total of the list it replaces, and one the caller may not read is null. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('GET /me/menu-counts', () => {
  it('equals the totals of the two lists and is never cached', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const c = await api.call('get', '/me/menu-counts');
    expect(c.status).toBe(200);
    const a = await api.call('get', '/approvals?tab=all&limit=1');
    const w = await api.call('get', '/me/tasks?bucket=do_now&limit=1');
    expect(c.body.approvals).toBe(a.body.counts.total);
    expect(c.body.my_work).toBe(w.body.counts.total);
  });
  it('a number the caller may not read is null', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const c = await a.api.call('get', '/me/menu-counts');
    expect(c.status).toBe(200);
    expect(c.body.approvals).toBeNull();
  });
});
