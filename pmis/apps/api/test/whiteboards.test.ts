import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** FT-37, migration 8075, contract 0.15.8075: the whiteboard — a personal visual canvas. */
const TAG = randomBytes(3).toString('hex');
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

const drawing = { elements: [
  { kind: 'pen', color: '#e11d48', width: 3, points: [{ x: 10, y: 10 }, { x: 60, y: 40 }, { x: 120, y: 20 }] },
  { kind: 'arrow', color: '#1d4ed8', width: 2, x1: 0, y1: 0, x2: 100, y2: 100 },
  { kind: 'text', color: '#111111', x: 40, y: 60, size: 18, text: 'pour here' },
] };

describe('whiteboard (FT-37, migration 8075, contract 0.15.8075)', () => {
  it('the feature flag door refuses a session with no signed-in actor', async () => {
    await expect(db.query('SELECT public.whiteboard_enabled()')).rejects.toMatchObject({ code: '42501' });
  });

  it('personal boards: save, open, list, unique title, archive; another person sees nothing', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const body = { title: `Sketch ${TAG}`, doc: drawing };
    const made = await ann.api.call('post', '/whiteboards', body);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ title: `Sketch ${TAG}`, doc: drawing });
    expect((await ann.api.call('post', '/whiteboards', { ...body, title: `sketch ${TAG}` })).status).toBe(409);
    expect((await ann.api.call('post', '/whiteboards', { ...body, title: '' })).status).toBe(422);
    expect((await ann.api.call('post', '/whiteboards', { ...body, doc: { elements: [{ kind: 'pen', color: 'red', width: 3, points: [{ x: 1, y: 1 }, { x: 2, y: 2 }] }] } })).status).toBe(422);
    expect((await ann.api.call('post', '/whiteboards', { ...body, doc: { elements: [{ kind: 'circle', x1: 0, y1: 0, x2: 9, y2: 9 }] } })).status).toBe(422);
    expect((await ann.api.call('post', '/whiteboards', { ...body, extra: 1 })).status).toBe(422);
    const list = await ann.api.call('get', '/whiteboards');
    expect(list.body.enabled).toBe(true);
    expect(list.body.items.map((b: { id: string }) => b.id)).toEqual([made.body.id]);
    expect((await ann.api.call('get', `/whiteboards/${made.body.id}`)).body).toMatchObject({ id: made.body.id, doc: drawing });
    // update the same board
    const more = { ...drawing, elements: [...drawing.elements, { kind: 'rect', color: '#047857', width: 2, x1: 5, y1: 5, x2: 50, y2: 60 }] };
    const upd = await ann.api.call('post', '/whiteboards', { id: made.body.id, title: `Sketch ${TAG}`, doc: more });
    expect(upd.status).toBe(201);
    expect(upd.body.doc.elements).toHaveLength(4);
    // another person: nothing
    expect((await ben.api.call('get', '/whiteboards')).body.items).toEqual([]);
    expect((await ben.api.call('get', `/whiteboards/${made.body.id}`)).status).toBe(404);
    expect((await ben.api.call('post', `/whiteboards/${made.body.id}/archive`)).status).toBe(404);
    expect((await ben.api.call('post', '/whiteboards', { id: made.body.id, title: `Stolen ${TAG}`, doc: drawing })).status).toBe(404);
    // archive keeps the row
    expect((await ann.api.call('post', `/whiteboards/${made.body.id}/archive`)).body).toMatchObject({ id: made.body.id });
    expect((await ann.api.call('get', '/whiteboards')).body.items).toEqual([]);
    const row = await db.query('SELECT is_active FROM user_whiteboards WHERE id = $1', [made.body.id]);
    expect(row.rows[0]).toEqual({ is_active: false });
  });

  it('the feature switch: read by all, set only by an admin with reason, step-up and If-Match, audited; off blocks saving', async () => {
    const admin = await plainAdmin(app, db);
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const get = (who: { api: { call: Function } }) => who.api.call('get', '/whiteboards/settings');
    const put = (who: { api: { call: Function } }, body: unknown, tag?: string) => who.api.call('put', '/whiteboards/settings', body, tag === undefined ? {} : { 'If-Match': tag });

    const cur = await get(ann);
    expect(cur.status).toBe(200);
    expect(cur.body).toMatchObject({ enabled: true, can_edit: false });
    expect((await get(admin)).body.can_edit).toBe(true);

    // the doors
    expect((await put(ann, { enabled: false, reason: 'FT-37 switch' })).status).toBe(403);
    expect((await put(admin, { enabled: false, reason: 'FT-37 switch' })).status).toBe(428);
    expect((await put(admin, { enabled: false, reason: 'FT-37 switch' }, '"999"')).status).toBe(412);
    expect((await put(admin, { enabled: false })).status).toBe(422);
    expect((await put(admin, { enabled: true, reason: 'FT-37 switch' }, String(cur.headers.etag))).status).toBe(409);

    const off = await put(admin, { enabled: false, reason: 'FT-37 switch' }, String(cur.headers.etag));
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ enabled: false });
    const a = await db.query(`SELECT before, after, reason FROM audit_log WHERE action = 'whiteboard_enabled_update' ORDER BY id DESC LIMIT 1`);
    expect(a.rows[0]).toMatchObject({ before: { enabled: true }, after: { enabled: false }, reason: 'FT-37 switch' });

    // while off: saving fails, the list still reads with enabled=false
    expect((await ann.api.call('post', '/whiteboards', { title: `Off ${TAG}`, doc: drawing })).status).toBe(409);
    expect((await ann.api.call('get', '/whiteboards')).body.enabled).toBe(false);

    const on = await put(admin, { enabled: true, reason: 'FT-37 switch back' }, String(off.headers.etag));
    expect(on.status).toBe(200);
    expect((await ann.api.call('post', '/whiteboards', { title: `On ${TAG}`, doc: drawing })).status).toBe(201);
    await db.query('UPDATE user_whiteboards SET is_active = false WHERE title LIKE $1', [`%${TAG}`]);
  });
});
