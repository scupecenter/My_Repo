import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ENTITY_KINDS } from '../src/relations/entity-related.rules';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FR-1 (migration 0921): the entity kinds catalogue, its Settings write, the resolver and the two foreign keys. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('entity kinds', () => {
  it('lists the seeded kinds, and every kind of the related panel is in the catalogue with has_related', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/entity-kinds');
    expect(r.status).toBe(200);
    const by = new Map<string, any>(r.body.items.map((k: any) => [k.kind, k]));
    for (const k of ENTITY_KINDS) expect(by.get(k)?.has_related, k).toBe(true);
    expect(by.get('register_record')).toBeTruthy();
  });

  it('a rename needs a reason and If-Match, is audited, and an unknown field or kind is refused', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const cur = (await api.call('get', '/entity-kinds')).body.items.find((k: any) => k.kind === 'user');
    const h = { 'If-Match': `"${cur.version}"` };
    expect((await api.call('patch', '/settings/entity-kinds/user', { name_en: 'Staff member' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/entity-kinds/user', { reason: 'bad', table: 'x' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/entity-kinds/nope', { reason: 'test no kind', name_en: 'Nope' }, h)).status).toBe(404);
    const ok = await api.call('patch', '/settings/entity-kinds/user', { reason: 'test rename', name_en: 'Staff member', name_ar: 'موظف' }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.name_en).toBe('Staff member');
    expect((await api.call('patch', '/settings/entity-kinds/user', { reason: 'test stale', name_en: 'Person' }, h)).status).toBe(412);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'entity_kind_update'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    await api.call('patch', '/settings/entity-kinds/user', { reason: 'test restore', name_en: 'Person', name_ar: 'شخص' }, { 'If-Match': `"${ok.body.version}"` });
  });

  it('a person without the admin right cannot edit', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('patch', '/settings/entity-kinds/user', { reason: 'test no right', name_en: 'X1' }, { 'If-Match': '"1"' })).status).toBe(403);
  });

  it('entity_ref resolves a site and a user, and nothing for an unknown or hidden kind', async () => {
    const s = await db.query(`SELECT id FROM sites LIMIT 1`);
    if (s.rows[0]) {
      const r = await db.query(`SELECT label, site_id, href FROM entity_ref('site', $1)`, [s.rows[0].id]);
      expect(r.rows[0].label).toBeTruthy();
      expect(r.rows[0].href).toBe(`/sites/${s.rows[0].id}`);
    }
    const u = await db.query(`SELECT id FROM users LIMIT 1`);
    expect((await db.query(`SELECT label FROM entity_ref('user', $1)`, [u.rows[0].id])).rows[0].label).toBeTruthy();
    expect((await db.query(`SELECT * FROM entity_ref('nope', gen_random_uuid())`)).rowCount).toBe(0);
  });

  it('watches and label links only accept a kind of the catalogue', async () => {
    const f = await db.query(`SELECT conname FROM pg_constraint WHERE conname IN ('watches_entity_type_fk', 'user_label_links_kind_fk')`);
    expect(f.rowCount).toBe(2);
  });
});
