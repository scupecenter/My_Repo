import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 0741, contract 0.15.621: personal record templates. */
/** Migration 4250, contract 0.15.4250 (FT-19): shared record templates and the default per register. */
const TAG = randomBytes(3).toString('hex');
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('personal record templates', () => {
  it('save, list per register, unique name, hide; another person sees nothing', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const body = { register_key: 'procurement', name: `Weekly ${TAG}`, record_type: 'pr', data: { remark: 'Spare parts', qty: 4, urgent: true } };
    const made = await ann.api.call('post', '/record-templates', body);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ register_key: 'procurement', name: `Weekly ${TAG}`, record_type: 'pr', data: { remark: 'Spare parts', qty: 4, urgent: true } });
    expect((await ann.api.call('post', '/record-templates', { ...body, name: `weekly ${TAG}` })).status).toBe(409);
    expect((await ann.api.call('post', '/record-templates', { ...body, name: '' })).status).toBe(422);
    expect((await ann.api.call('post', '/record-templates', { ...body, data: { x: { nested: 1 } } })).status).toBe(422);
    expect((await ann.api.call('get', '/record-templates?register_key=procurement')).body.items.map((t: { id: string }) => t.id)).toEqual([made.body.id]);
    expect((await ann.api.call('get', '/record-templates?register_key=gecol')).body.items).toEqual([]);
    expect((await ben.api.call('get', '/record-templates?register_key=procurement')).body.items).toEqual([]);
    expect((await ben.api.call('post', `/record-templates/${made.body.id}/archive`)).status).toBe(404);
    expect((await ann.api.call('post', `/record-templates/${made.body.id}/archive`)).body).toMatchObject({ id: made.body.id });
    expect((await ann.api.call('get', '/record-templates?register_key=procurement')).body.items).toEqual([]);
    const row = await db.query('SELECT is_active FROM user_record_templates WHERE id = $1', [made.body.id]);
    expect(row.rows[0]).toEqual({ is_active: false });
    expect((await ann.api.call('get', '/record-templates')).status).toBe(422);
  });
});

describe('shared record templates and the default per register', () => {
  it('shares with the team, names a default, and hides on unshare', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const admin = await plainAdmin(app, db);
    const list = async (who: Actor) => (((await who.api.call('get', '/record-templates?register_key=procurement')).body.items) as { id: string }[]).map((t) => t.id);
    const mine = { register_key: 'procurement', name: `Team ${TAG}`, record_type: 'pr', data: { remark: 'Shared', qty: 1 } };
    const personal = await ann.api.call('post', '/record-templates', { ...mine, name: `Mine ${TAG}` });
    expect(personal.status).toBe(201);
    expect(personal.body).toMatchObject({ shared: false, is_default: false });
    expect(await list(ben)).not.toContain(personal.body.id);
    // a shared name already in use is refused
    const shared = await ann.api.call('post', '/record-templates', { ...mine, shared: true });
    expect(shared.status).toBe(201);
    expect(shared.body).toMatchObject({ shared: true, is_default: false });
    expect(typeof shared.body.owner_id).toBe('string');
    expect(typeof shared.body.owner_name).toBe('string');
    expect(await list(ben)).toContain(shared.body.id);
    expect((await ann.api.call('post', '/record-templates', { ...mine, shared: true, name: `team ${TAG}` })).status).toBe(409);
    // naming the default is a System Admin only, and only a shared template can be the default
    expect((await ann.api.call('post', `/record-templates/${shared.body.id}/set-default`)).status).toBe(403);
    expect((await admin.api.call('post', `/record-templates/${personal.body.id}/set-default`)).status).toBe(422);
    const def = await admin.api.call('post', `/record-templates/${shared.body.id}/set-default`);
    expect(def.status).toBe(200);
    expect(def.body).toMatchObject({ is_default: true });
    const items = (await ann.api.call('get', '/record-templates?register_key=procurement')).body.items;
    expect(items[0]).toMatchObject({ id: shared.body.id, is_default: true });
    // unsharing clears the default and hides the template from the team; another person cannot share it
    expect((await ben.api.call('post', `/record-templates/${shared.body.id}/share`, { shared: true })).status).toBe(404);
    const un = await ann.api.call('post', `/record-templates/${shared.body.id}/share`, { shared: false });
    expect(un.status).toBe(200);
    expect(un.body).toMatchObject({ shared: false, is_default: false });
    expect(await list(ben)).not.toContain(shared.body.id);
    const row = await db.query('SELECT shared, is_default FROM user_record_templates WHERE id = $1', [shared.body.id]);
    expect(row.rows[0]).toEqual({ shared: false, is_default: false });
  });
});
