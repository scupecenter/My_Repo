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

  it('ties a template to a real register: unknown or archived registers are refused and hidden; retired fields are listed (gap 25, migration 4283)', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const key = `tplreg_${TAG}`;
    expect((await ann.api.call('post', '/record-templates', { register_key: key, name: 'Ghost', data: { a: 'x' } })).status).toBe(422);
    await db.query("INSERT INTO register_definitions (register_key, name_en, module_key) VALUES ($1, 'Template test register', 'sites')", [key]);
    await db.query("INSERT INTO register_fields (register_key, code, label_en, field_type) VALUES ($1, 'kept', 'Kept', 'text'), ($1, 'gone', 'Gone', 'text')", [key]);
    const made = await ann.api.call('post', '/record-templates', { register_key: key, name: 'Mine', data: { kept: 'a', gone: 'b', base_only: 'c' } });
    expect(made.status).toBe(201);
    expect(made.body.retired_keys).toEqual([]);
    await db.query("UPDATE register_fields SET is_active = false WHERE register_key = $1 AND code = 'gone'", [key]);
    const listed = await ann.api.call('get', `/record-templates?register_key=${key}`);
    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0].retired_keys).toEqual(['gone']);
    await db.query('UPDATE register_definitions SET is_active = false WHERE register_key = $1', [key]);
    expect((await ann.api.call('get', `/record-templates?register_key=${key}`)).body.items).toEqual([]);
    expect((await ann.api.call('post', '/record-templates', { register_key: key, name: 'Again', data: {} })).status).toBe(422);
    expect((await db.query('SELECT count(*)::int AS n FROM user_record_templates WHERE register_key = $1 AND is_active', [key])).rows[0].n).toBe(1);
  });
});
