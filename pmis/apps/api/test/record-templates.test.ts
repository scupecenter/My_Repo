import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Migration 0741, contract 0.15.621: personal record templates. */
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

  it('my default (0949): one per person and register, only my own, cleared on hide, others unaffected', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const mk = async (n: string, key = 'procurement') => (await ann.api.call('post', '/record-templates', { register_key: key, name: `${n} ${TAG}`, data: { remark: n } })).body;
    const a = await mk('A'), b = await mk('B'), c = await mk('C', 'gecol');
    expect(a.is_default).toBe(false);
    expect((await ann.api.call('post', `/record-templates/${a.id}/default`, { default: true })).body).toMatchObject({ id: a.id, is_default: true });
    expect((await ann.api.call('post', `/record-templates/${c.id}/default`, { default: true })).body.is_default).toBe(true);
    expect((await ann.api.call('post', `/record-templates/${b.id}/default`, { default: true })).body.is_default).toBe(true);
    const list = (await ann.api.call('get', '/record-templates?register_key=procurement')).body.items as { id: string; is_default: boolean }[];
    expect(list.filter((t) => t.is_default).map((t) => t.id)).toEqual([b.id]);
    expect(((await ann.api.call('get', '/record-templates?register_key=gecol')).body.items as { is_default: boolean }[]).map((t) => t.is_default)).toEqual([true]);
    expect((await ben.api.call('post', `/record-templates/${b.id}/default`, { default: true })).status).toBe(404);
    expect((await ann.api.call('post', `/record-templates/${b.id}/default`, { default: 'yes' })).status).toBe(422);
    expect((await ann.api.call('post', `/record-templates/${b.id}/default`, { default: false })).body.is_default).toBe(false);
    await ann.api.call('post', `/record-templates/${a.id}/default`, { default: true });
    await ann.api.call('post', `/record-templates/${a.id}/archive`);
    const after = await db.query('SELECT is_default FROM user_record_templates WHERE id = $1', [a.id]);
    expect(after.rows[0]).toEqual({ is_default: false });
    expect((await ann.api.call('post', `/record-templates/${a.id}/default`, { default: true })).status).toBe(404);
  });
});
