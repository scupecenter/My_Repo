import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** N-045 option B: a request is a record, an administrator decides, nothing is granted by either step. */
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

describe('access requests', () => {
  it('a person asks once per page, a second ask returns the same request, and nobody sees the list without the right', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const r1 = await a.api.call('post', '/access-requests', { area: '/reports/finance' });
    expect(r1.status).toBe(201);
    const r2 = await a.api.call('post', '/access-requests', { area: '/reports/finance' });
    expect(r2.body.id).toBe(r1.body.id);
    expect((await a.api.call('get', '/access-requests')).status).toBe(403);
    expect((await a.api.call('post', '/access-requests', { area: 'no-slash' })).status).toBe(422);
  });
  it('an administrator lists it, decides it with a step-up and a reason, and a second decision is a conflict', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    const made = await a.api.call('post', '/access-requests', { area: '/reports/costs' });
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await api.stepUp(admin.password)).status).toBe(200);
    const list = await api.call('get', '/access-requests?status=open');
    expect(list.body.items.some((i: { id: string }) => i.id === made.body.id)).toBe(true);
    const d = await api.call('post', `/access-requests/${made.body.id}/decision`, { status: 'declined', reason: 'not needed for this role' });
    expect(d.status).toBe(204);
    const again = await api.call('post', `/access-requests/${made.body.id}/decision`, { status: 'declined', reason: 'second try here' });
    expect(again.status).toBe(409);
  });
});
