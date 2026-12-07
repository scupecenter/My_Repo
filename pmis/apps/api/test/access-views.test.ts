import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** N-040, N-045: read-only access views. They answer from the same data as GET /me and change nothing. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

describe('GET /users/{id}/effective-access', () => {
  it('a System Admin shows everything, and the answer equals the person\'s own GET /me', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const me = await api.call('get', '/me');
    const r = await api.call('get', `/users/${me.body.user.id}/effective-access`);
    expect(r.status).toBe(200);
    expect(r.body.effective.grants).toEqual(me.body.effective.grants);
  });
  it('is refused without View on Users and roles', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r = await a.api.call('get', '/users/00000000-0000-4000-8000-000000000001/effective-access');
    expect(r.status).toBe(403);
  });
});

describe('GET /permissions/unopenable-modules', () => {
  it('lists only the nine watched modules and is refused without View on roles or users', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/permissions/unopenable-modules');
    expect(r.status).toBe(200);
    const watched = ['car_dispatcher', 'competencies', 'daily_plan', 'deliverables', 'financial_advances', 'incidents', 'invoices', 'lessons_learned', 'tools_equipment'];
    for (const i of r.body.items) expect(watched).toContain(i.module_key);
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/permissions/unopenable-modules')).status).toBe(403);
  });
});
