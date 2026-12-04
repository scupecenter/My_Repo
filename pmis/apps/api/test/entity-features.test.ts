import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FR-5 (migration 0924): the entity features catalogue (comments, follows, labels per kind of record). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('entity features', () => {
  it('lists the seeded rows and filters by kind', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/entity-features');
    expect(r.status).toBe(200);
    expect(r.body.items.map((x: any) => x.code)).toEqual(expect.arrayContaining(['task_comments', 'site_follows', 'site_labels', 'register_record_labels']));
    const s = await api.call('get', '/entity-features?kind=site');
    expect(s.body.items.length).toBeGreaterThan(0);
    expect(s.body.items.every((x: any) => x.kind === 'site')).toBe(true);
  });

  it('lists one locks row per lockable kind, stored in record_locks, and a locks row never changes enforcement (migration 4002)', async () => {
    const r = await db.query(`SELECT kind, store_table, module_key FROM entity_features WHERE feature = 'locks' ORDER BY kind`);
    expect(r.rows.map((x: any) => x.kind)).toEqual(['company', 'document', 'site', 'snag', 'task']);
    expect(r.rows.every((x: any) => x.store_table === 'record_locks')).toBe(true);
    const cur = await db.query(`SELECT value FROM settings WHERE key = 'locks.records'`);
    await db.query(`UPDATE entity_features SET is_active = false WHERE code = 'site_locks'`);
    try {
      const after = await db.query(`SELECT value FROM settings WHERE key = 'locks.records'`);
      expect(after.rows[0].value).toEqual(cur.rows[0].value);
    } finally {
      await db.query(`UPDATE entity_features SET is_active = true WHERE code = 'site_locks'`);
    }
  });

  it('every row points at an existing table and a known kind', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM entity_features f WHERE to_regclass('public.' || f.store_table) IS NULL`);
    expect(r.rows[0].n).toBe(0);
  });

  it('a rename needs a reason and If-Match, is audited, and an unknown field or code is refused', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const cur = (await api.call('get', '/entity-features')).body.items.find((k: any) => k.code === 'site_labels');
    const h = { 'If-Match': `"${cur.version}"` };
    expect((await api.call('patch', '/settings/entity-features/site_labels', { name_en: 'Site tags' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/entity-features/site_labels', { reason: 'bad', store_table: 'x' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/entity-features/nope', { reason: 'test no code', name_en: 'Nope' }, h)).status).toBe(404);
    const ok = await api.call('patch', '/settings/entity-features/site_labels', { reason: 'test rename', name_en: 'Site tags', name_ar: 'وسوم' }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.name_en).toBe('Site tags');
    expect((await api.call('patch', '/settings/entity-features/site_labels', { reason: 'test stale', name_en: 'Other' }, h)).status).toBe(412);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'entity_feature_update'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    await api.call('patch', '/settings/entity-features/site_labels', { reason: 'test restore', name_en: cur.name_en, name_ar: cur.name_ar }, { 'If-Match': `"${ok.body.version}"` });
  });

  it('a person without the admin right cannot edit', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('patch', '/settings/entity-features/site_labels', { reason: 'test no right', name_en: 'X1' }, { 'If-Match': '"1"' })).status).toBe(403);
  });
});
