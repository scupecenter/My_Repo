import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * UX-6 step 1 (0.15.1066, migration 1678): the checklist of #812 inside any record. The rights are the ones of the parent: on a task the sites right in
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

  it('UX-6 step 2: linked records of the listed link types count as sub-items, done by their state; Settings validates the keys', async () => {
    const s = await makeSite(db, REGION);
    const parent = await makeTask(db, s, 'A1', 'open');
    const doneTask = await makeTask(db, s, 'A2', 'approved');
    const openTask = await makeTask(db, s, 'A3', 'open');
    await db.query(`INSERT INTO link_types (code, name_en, from_kind, to_kind, source) VALUES ('ux6_sub', 'Sub task', 'task', 'task', 'manual') ON CONFLICT (code) DO NOTHING`);
    await db.query(`INSERT INTO record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref) VALUES ('ux6_sub', 'task', $1, 'task', $2, 'ux6'), ('ux6_sub', 'task', $1, 'task', $3, 'ux6')`, [parent, doneTask, openTask]);
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const admin = await plainAdmin(app, db);
    await a.api.call('post', `/checklists/task/${parent}`, { label: 'Own item' });

    expect((await a.api.call('get', `/checklists/task/${parent}`)).body).toMatchObject({ total: 1, done: 0, sub_items: [] });

    const cur = await admin.api.call('get', '/settings/ui-features');
    const bad = await admin.api.call('put', '/settings/ui-features', { sections: { checklists: { weighted_kinds: [], sub_item_link_types: ['nope'], done_states: [] } }, reason: 'Bad type' }, { 'If-Match': String(cur.headers.etag) });
    expect(bad.status).toBe(422);
    const ok = await admin.api.call('put', '/settings/ui-features', { sections: { checklists: { weighted_kinds: [], sub_item_link_types: ['ux6_sub'], done_states: ['approved'] } }, reason: 'Count sub tasks' }, { 'If-Match': String(cur.headers.etag) });
    expect(ok.status).toBe(200);

    const g = (await a.api.call('get', `/checklists/task/${parent}`)).body;
    expect(g).toMatchObject({ total: 3, done: 1, pct: 33.3 });
    expect(g.sub_items.map((x: { id: string; done: boolean }) => [x.id, x.done]).sort()).toEqual([[doneTask, true], [openTask, false]].sort());

    await admin.api.call('put', '/settings/ui-features', { sections: { checklists: { weighted_kinds: [], sub_item_link_types: [], done_states: ['approved'] } }, reason: 'Back' }, { 'If-Match': String(ok.headers.etag) });
  });
});
