import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/**
 * N-067 part 2 (0.15.887, migration 0887): the checklist of a task and a tick on each item. Reading follows the task's region read scope (a stranger gets
 * 404); adding, ticking and removing need the sites edit right in the region (a reader gets 403). Region 6, shared with few others.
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

describe('N-067 task checklist', () => {
  it('an editor adds items, ticks one (who and when), unticks it and removes one; the order closes up', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });

    const one = (await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'Earthing checked' })).body;
    const two = (await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'Photos taken' })).body;
    expect([one.position, two.position]).toEqual([0, 1]);

    const ticked = await a.api.call('patch', `/tasks/${tid}/checklist/${one.id}`, { done: true });
    expect(ticked.status).toBe(200);
    expect(ticked.body.done).toBe(true);
    expect(ticked.body.done_by.id).toBe(a.user.id);
    expect(ticked.body.done_at).toBeTruthy();

    let list = (await a.api.call('get', `/tasks/${tid}/checklist`)).body;
    expect(list).toMatchObject({ can_edit: true, done: 1, total: 2 });

    const unticked = await a.api.call('patch', `/tasks/${tid}/checklist/${one.id}`, { done: false });
    expect(unticked.body).toMatchObject({ done: false, done_by: null, done_at: null });

    expect((await a.api.call('delete', `/tasks/${tid}/checklist/${one.id}`)).status).toBe(204);
    list = (await a.api.call('get', `/tasks/${tid}/checklist`)).body;
    expect(list.items.map((i: { label: string; position: number }) => [i.label, i.position])).toEqual([['Photos taken', 0]]);
  });

  it('a reader sees the list but cannot write (403); a stranger from another region gets 404; a bad label is 422', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view', 'edit'), regions: [1], modules: null });
    const it = (await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'Mast photo' })).body;

    const seen = (await reader.api.call('get', `/tasks/${tid}/checklist`)).body;
    expect(seen).toMatchObject({ can_edit: false, total: 1 });
    expect((await reader.api.call('post', `/tasks/${tid}/checklist`, { label: 'x' })).status).toBe(403);
    expect((await reader.api.call('patch', `/tasks/${tid}/checklist/${it.id}`, { done: true })).status).toBe(403);
    expect((await reader.api.call('delete', `/tasks/${tid}/checklist/${it.id}`)).status).toBe(403);

    expect((await stranger.api.call('get', `/tasks/${tid}/checklist`)).status).toBe(404);
    expect((await stranger.api.call('post', `/tasks/${tid}/checklist`, { label: 'x' })).status).toBe(404);

    expect((await a.api.call('post', `/tasks/${tid}/checklist`, { label: '   ' })).status).toBe(422);
    expect((await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'y'.repeat(201) })).status).toBe(422);
    const missing = '00000000-0000-0000-0000-000000000000';
    expect((await a.api.call('patch', `/tasks/${tid}/checklist/${missing}`, { done: true })).status).toBe(404);
  });

  it('a task holds at most 50 items', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'A1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    for (let n = 0; n < 50; n += 1) expect((await a.api.call('post', `/tasks/${tid}/checklist`, { label: `item ${n}` })).status).toBe(201);
    expect((await a.api.call('post', `/tasks/${tid}/checklist`, { label: 'one more' })).status).toBe(422);
    const n = await db.query('SELECT count(*)::int AS n FROM task_checklist_items WHERE task_id = $1', [tid]);
    expect(n.rows[0].n).toBe(50);
  });
});
