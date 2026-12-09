import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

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
});

describe('template gallery (FT-40, migration 8074, contract 0.15.8074)', () => {
  it('shared starter templates: everyone reads the enabled ones, an admin sets them with reason, step-up and If-Match, audited', async () => {
    const admin = await plainAdmin(app, db);
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const get = (who: { api: { call: Function } }) => who.api.call('get', '/record-templates/gallery');
    const put = (who: { api: { call: Function } }, body: unknown, tag?: string) => who.api.call('put', '/record-templates/gallery', body, tag === undefined ? {} : { 'If-Match': tag });

    // every signed-in user reads; the gallery starts empty
    const empty = await get(ann);
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ entries: [], can_edit: false });

    const entries = [
      { code: 'pr_outsourced', title_en: 'Outsourced PR', title_ar: 'طلب شراء', desc_en: 'Start a CW outsourced purchase', desc_ar: '', register_key: 'procurement', record_type: 'pr', data: { scope: 'CW', delivery: 'Outsourced' }, enabled: true },
      { code: 'hidden_one', title_en: 'Hidden', title_ar: 'مخفي', desc_en: '', desc_ar: '', register_key: 'procurement', record_type: null, data: {}, enabled: false },
    ];
    // the doors: only an admin, with a reason, step-up and If-Match
    expect((await put(ann, { entries, reason: 'FT-40 gallery' })).status).toBe(403);
    expect((await put(admin, { entries, reason: 'FT-40 gallery' })).status).toBe(428);
    expect((await put(admin, { entries, reason: 'FT-40 gallery' }, '"999"')).status).toBe(412);
    expect((await put(admin, { entries })).status).toBe(422);
    for (const bad of [
      { entries: [...entries, { code: 'Bad Code' }] },
      { entries: [...entries, { code: 'pr2', title_en: 'X', title_ar: 'X', register_key: 'no_such_register', data: {} }] },
      { entries: [...entries, { code: 'pr2', title_en: 'X', title_ar: 'X', register_key: 'procurement', data: {}, extra: 1 }] },
      { entries, extra: 1 },
    ]) expect((await put(admin, { reason: 'FT-40 gallery', ...bad }, String(empty.headers.etag))).status, JSON.stringify(bad)).toBe(422);

    const ok = await put(admin, { entries, reason: 'FT-40 gallery' }, String(empty.headers.etag));
    expect(ok.status).toBe(200);
    expect(ok.body.can_edit).toBe(true);
    expect(ok.body.entries).toHaveLength(2);
    const a = await db.query(`SELECT before, after, reason FROM audit_log WHERE action = 'templates_gallery_update' ORDER BY id DESC LIMIT 1`);
    expect(a.rows[0].after.entries).toHaveLength(2);
    expect(a.rows[0].reason).toBe('FT-40 gallery');

    // a plain user reads the enabled entries only; the admin reads them all
    const seen = await get(ann);
    expect(seen.body.entries.map((e: { code: string }) => e.code)).toEqual(['pr_outsourced']);
    expect(seen.body.entries[0]).toMatchObject({ title_en: 'Outsourced PR', register_key: 'procurement', record_type: 'pr', data: { scope: 'CW', delivery: 'Outsourced' } });
    expect(seen.body.can_edit).toBe(false);
    expect((await get(admin)).body.entries).toHaveLength(2);

    // the same values again are a 409; hiding keeps the entry
    expect((await put(admin, { entries, reason: 'FT-40 gallery again' }, String(ok.headers.etag))).status).toBe(409);
    const off = await put(admin, { entries: [entries[0]], reason: 'FT-40 gallery trim' }, String(ok.headers.etag));
    expect(off.status).toBe(200);
    expect((await get(ann)).body.entries).toHaveLength(1);
    expect((await put(admin, { entries: [], reason: 'FT-40 gallery reset' }, String(off.headers.etag))).status).toBe(200);
  });
});
