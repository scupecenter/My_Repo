import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/**
 * UX-6 step 1 (0.15.1066, migration 1066): the checklist of #812 inside any record. The rights are the ones of the parent: on a task the sites right in
 * its region. The task doors of 0887 and the generic doors share one table. Region 6.
 */
const REGION = 6;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('UX-6 record checklist', () => {
  it('the generic door and the task door see the same items; the roll-up is derived', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });

    const old = (await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'From the task door' })).body;
    const neu = (await a.api.call('post', `/checklists/task/${tid}`, { label: 'From the generic door', weight: 3 })).body;
    expect(neu.weight).toBe(3);
    await a.api.call('patch', `/checklists/task/${tid}/${old.id}`, { done: true });

    const g = (await a.api.call('get', `/checklists/task/${tid}`)).body;
    expect(g).toMatchObject({ kind: 'task', can_edit: true, done: 1, total: 2, pct: 50, weighted: false });
    expect((await a.api.call('get', `/tasks/${tid}/checklist`)).body).toMatchObject({ done: 1, total: 2 });

    expect((await a.api.call('delete', `/checklists/task/${tid}/${neu.id}`)).status).toBe(204);
    expect((await a.api.call('get', `/checklists/task/${tid}`)).body).toMatchObject({ done: 1, total: 1, pct: 100 });
  });

  it('a reader cannot write (403), a stranger gets 404, an unknown kind is 404 and a bad item is 422', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view', 'edit'), regions: [1], modules: null });
    await a.api.call('post', `/checklists/task/${tid}`, { label: 'Mast photo' });

    expect((await reader.api.call('get', `/checklists/task/${tid}`)).body).toMatchObject({ can_edit: false, total: 1 });
    expect((await reader.api.call('post', `/checklists/task/${tid}`, { label: 'x' })).status).toBe(403);
    expect((await stranger.api.call('get', `/checklists/task/${tid}`)).status).toBe(404);
    expect((await a.api.call('get', `/checklists/other/${tid}`)).status).toBe(404);
    expect((await a.api.call('post', `/checklists/task/${tid}`, { label: '   ' })).status).toBe(422);
    expect((await a.api.call('post', `/checklists/task/${tid}`, { label: 'x', weight: 0 })).status).toBe(422);
  });
});
