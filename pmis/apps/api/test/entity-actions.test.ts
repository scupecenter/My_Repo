import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * FR-6b..d (0.15.927, no migration): follow, labels and activity by kind and id. Each must give what the owning reader gives, to the same people only, and
 * follow the Settings switch of the feature. Region 9, shared with nobody else.
 */
const REGION = 9;
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en, name_ar) VALUES (8, 'T8', 'T8', 'T8'), (9, 'T9', 'T9', 'T9') ON CONFLICT (id) DO NOTHING`);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('follow, labels and activity by kind', () => {
  it('follows and stops following a site, and the switch in Settings hides the follow', async () => {
    const s = await makeSite(db, REGION);
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    expect((await a.api.call('put', `/entities/site/${s}/follow`)).status).toBe(200);
    const mine = await a.api.call('get', '/me/follows');
    expect(mine.body.items.some((x: any) => x.entity_id === s)).toBe(true);
    expect((await a.api.call('delete', `/entities/site/${s}/follow`)).status).toBe(204);
    await db.query(`UPDATE entity_features SET is_active = false WHERE code = 'site_follows'`);
    try {
      expect((await a.api.call('put', `/entities/site/${s}/follow`)).status).toBe(404);
      expect((await a.api.call('delete', `/entities/site/${s}/follow`)).status).toBe(204);
    } finally {
      await db.query(`UPDATE entity_features SET is_active = true WHERE code = 'site_follows'`);
    }
  });

  it('reads labels of a record, refuses a kind without the feature and a bad id', async () => {
    const s = await makeSite(db, REGION);
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const r = await a.api.call('get', `/entities/site/${s}/labels`);
    expect(r.status).toBe(200);
    expect(r.body.items).toEqual([]);
    expect((await a.api.call('get', `/entities/task/${s}/labels`)).status).toBe(404);
    expect((await a.api.call('get', `/entities/site/not-a-uuid/labels`)).status).toBe(422);
  });

  it('gives the same activity as the task history, and a stranger gets 404 on both', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'B1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION + 1], modules: null });
    const old = await a.api.call('get', `/tasks/${tid}/history`);
    const one = await a.api.call('get', `/entities/task/${tid}/activity`);
    expect(one.status).toBe(200);
    expect(one.body.items.map((x: any) => x.id)).toEqual(old.body.items.map((x: any) => x.id));
    expect((await stranger.api.call('get', `/tasks/${tid}/history`)).status).toBe(404);
    expect((await stranger.api.call('get', `/entities/task/${tid}/activity`)).status).toBe(404);
    expect((await a.api.call('get', `/entities/company/${tid}/activity`)).status).toBe(404);
  });

  it('merges history and comments into one feed with include=comments, oldest first, and pages it', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'B1', 'open');
    const a = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const stranger = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION + 1], modules: null });
    expect((await a.api.call('post', `/tasks/${tid}/comments`, { body: 'first' })).status).toBeLessThan(300);
    expect((await a.api.call('post', `/tasks/${tid}/comments`, { body: 'second' })).status).toBeLessThan(300);
    const plain = await a.api.call('get', `/entities/task/${tid}/activity`);
    expect(plain.body.items.every((x: any) => x.kind === undefined)).toBe(true);
    const all = await a.api.call('get', `/entities/task/${tid}/activity?include=comments`);
    expect(all.status).toBe(200);
    expect(all.body.items.filter((x: any) => x.kind === 'comment').map((x: any) => x.body)).toEqual(['first', 'second']);
    const at = all.body.items.map((x: any) => x.at);
    expect([...at].sort()).toEqual(at);
    const p1 = await a.api.call('get', `/entities/task/${tid}/activity?include=comments&limit=1`);
    expect(p1.body.items).toHaveLength(1);
    expect(p1.body.page.next_cursor).toBeTruthy();
    expect((await stranger.api.call('get', `/entities/task/${tid}/activity?include=comments`)).status).toBe(404);
    expect((await a.api.call('get', `/entities/task/${tid}/activity?include=comments,links`)).status).toBe(200);
    expect((await a.api.call('get', `/entities/task/${tid}/activity?include=nope`)).status).toBe(422);
  });
});

describe('record locks (FR-6 step 3, migration 1116)', () => {
  it('is off by default, locks and unlocks with a reason, and lists the events in the feed', async () => {
    const s = await makeSite(db, REGION);
    const tid = await makeTask(db, s, 'B1', 'open');
    const admin = await plainAdmin(app, db);
    const editor = await actor(app, db, { level: 'entry', grants: G('sites', 'view', 'edit'), regions: [REGION], modules: null });
    const cur = await admin.api.call('get', '/settings/record-locks');
    expect(cur.body.enabled).toBe(false);
    expect((await admin.api.call('put', `/entities/task/${tid}/lock`, { locked: true, reason: 'Freeze it' })).status).toBe(409);
    const on = await admin.api.call('put', '/settings/record-locks', { reason: 'Draft check', enabled: true, excluded_kinds: [] }, { 'If-Match': cur.headers.etag as string });
    expect(on.status).toBe(200);
    expect((await editor.api.call('put', `/entities/task/${tid}/lock`, { locked: true, reason: 'Not mine to do' })).status).toBe(403);
    expect((await admin.api.call('put', `/entities/task/${tid}/lock`, { locked: true, reason: 'Freeze it' })).status).toBe(200);
    expect((await admin.api.call('get', `/entities/task/${tid}/lock`)).body.locked).toBe(true);
    const feed = await admin.api.call('get', `/entities/task/${tid}/activity?include=locks`);
    expect(feed.body.items.filter((x: any) => x.kind === 'lock').map((x: any) => x.action)).toEqual(['locked']);
    expect((await admin.api.call('put', `/entities/task/${tid}/lock`, { locked: false, reason: 'Done with it' })).status).toBe(200);
    const off = await admin.api.call('put', '/settings/record-locks', { reason: 'Back to off', enabled: false, excluded_kinds: [] }, { 'If-Match': on.headers.etag as string });
    expect(off.status).toBe(200);
  });
});
