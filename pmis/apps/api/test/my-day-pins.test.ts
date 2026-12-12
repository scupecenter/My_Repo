import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/** C5-12 (migrations 10550 + 10551, contracts 0.15.10550 / 0.15.10551): GET/POST /me/day/pins and GET/PUT /me/day/prefs. */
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

async function notify(userId: string, title: string): Promise<string> {
  const id = randomUUID();
  await db.query(`INSERT INTO notifications (id, user_id, channel, kind, title, body) VALUES ($1, $2, 'in_app', 'mention', $3, NULL)`, [id, userId, title]);
  return id;
}

describe('GET /me/day/pins', () => {
  it('refuses a call without a session', async () => {
    expect((await new Api(app).raw('get', '/me/day/pins')).status).toBe(401);
    expect((await new Api(app).raw('post', '/me/day/pins', { op: 'remove', kind: 'notification', ref_id: randomUUID() })).status).toBe(401);
    expect((await new Api(app).raw('get', '/me/day/prefs')).status).toBe(401);
    expect((await new Api(app).raw('put', '/me/day/prefs', { box_order: [] })).status).toBe(401);
  });
  it('answers empty pins with the limit, and the default (empty) box order', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const res = await a.api.call('get', '/me/day/pins');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pins: [], pins_limit: 20, count: 0 });
    const prefs = await a.api.call('get', '/me/day/prefs');
    expect(prefs.status).toBe(200);
    expect(prefs.body).toEqual({ box_order: [] });
  });
  it('the ui.features section my_day carries pins_limit (default 20)', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const cur = await a.api.call('get', '/settings/ui-features');
    expect(cur.body.sections.my_day.pins_limit).toBe(20);
  });
});

describe('POST /me/day/pins', () => {
  it('pins the caller\'s own notification with its title and link, is idempotent, and unpins it', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const id = await notify(a.user.id, 'pin me');
    const added = await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: id, source_box: 'inbox' });
    expect(added.status).toBe(200);
    expect(added.body.count).toBe(1);
    expect(added.body.pins_limit).toBe(20);
    expect(added.body.pins[0]).toMatchObject({ kind: 'notification', ref_id: id, source_box: 'inbox', position: 0, resolved: true, label: 'pin me', link: '/inbox' });
    const again = await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: id, source_box: 'inbox' });
    expect(again.status).toBe(200);
    expect(again.body.count).toBe(1);
    const removed = await a.api.call('post', '/me/day/pins', { op: 'remove', kind: 'notification', ref_id: id });
    expect(removed.status).toBe(200);
    expect(removed.body).toEqual({ pins: [], pins_limit: 20, count: 0 });
  });
  it('refuses a pin to an item that is gone or not the caller\'s, and a kind from the wrong box', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const b = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const others = await notify(b.user.id, 'not mine');
    expect((await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: others, source_box: 'inbox' })).status).toBe(422);
    expect((await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: randomUUID(), source_box: 'inbox' })).status).toBe(422);
    expect((await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'task', ref_id: randomUUID(), source_box: 'inbox' })).status).toBe(422);
    expect((await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: 'not-a-uuid', source_box: 'inbox' })).status).toBe(422);
    // the other user's pins never leak into this user's list
    expect((await b.api.call('get', '/me/day/pins')).body.count).toBe(0);
  });
  it('reorders pins and refuses an order that does not hold exactly the pins', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const first = await notify(a.user.id, 'first pin');
    const second = await notify(a.user.id, 'second pin');
    await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: first, source_box: 'inbox' });
    await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: second, source_box: 'inbox' });
    const swapped = await a.api.call('post', '/me/day/pins', {
      op: 'reorder',
      pins: [
        { kind: 'notification', ref_id: second },
        { kind: 'notification', ref_id: first },
      ],
    });
    expect(swapped.status).toBe(200);
    expect(swapped.body.pins.map((p: { ref_id: string }) => p.ref_id)).toEqual([second, first]);
    expect(swapped.body.pins.map((p: { position: number }) => p.position)).toEqual([0, 1]);
    expect((await a.api.call('post', '/me/day/pins', { op: 'reorder', pins: [{ kind: 'notification', ref_id: first }] })).status).toBe(422);
    expect((await a.api.call('post', '/me/day/pins', { op: 'reorder', pins: [{ kind: 'notification', ref_id: first }, { kind: 'notification', ref_id: randomUUID() }] })).status).toBe(422);
  });
  it('refuses the 21st pin at the declared cap of 20', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push(await notify(a.user.id, `cap pin ${i}`));
    for (const id of ids) {
      expect((await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: id, source_box: 'inbox' })).status).toBe(200);
    }
    const extra = await notify(a.user.id, 'over the cap');
    const res = await a.api.call('post', '/me/day/pins', { op: 'add', kind: 'notification', ref_id: extra, source_box: 'inbox' });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/20/);
    expect((await a.api.call('get', '/me/day/pins')).body.count).toBe(20);
  });
});

describe('PUT /me/day/prefs', () => {
  it('saves and reads the box order, and restores the default with an empty list', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    const saved = await a.api.call('put', '/me/day/prefs', { box_order: ['inbox', 'late', 'due_today'] });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ box_order: ['inbox', 'late', 'due_today'] });
    expect((await a.api.call('get', '/me/day/prefs')).body).toEqual({ box_order: ['inbox', 'late', 'due_today'] });
    const cleared = await a.api.call('put', '/me/day/prefs', { box_order: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({ box_order: [] });
  });
  it('refuses an unknown box, a duplicate box, and more than the eleven boxes', async () => {
    const a = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [7], modules: null });
    expect((await a.api.call('put', '/me/day/prefs', { box_order: ['nope'] })).status).toBe(422);
    expect((await a.api.call('put', '/me/day/prefs', { box_order: ['late', 'late'] })).status).toBe(422);
    expect((await a.api.call('put', '/me/day/prefs', {
      box_order: ['late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings', 'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations', 'late'],
    })).status).toBe(422);
    expect((await a.api.call('get', '/me/day/prefs')).body).toEqual({ box_order: [] });
  });
});
