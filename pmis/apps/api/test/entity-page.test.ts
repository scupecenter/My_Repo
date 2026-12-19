import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** LH-9 (contract 0.15.10841): the page of any kind of record in the entity catalogue. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('entity page', () => {
  it('answers for a kind that has no related panel (register record) and for one that has (site)', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const rec = await db.query(`SELECT entity_id FROM register_records WHERE is_current LIMIT 1`);
    if (rec.rows[0]) {
      const r = await api.call('get', `/entities/register_record/${rec.rows[0].entity_id}/page`);
      expect(r.status).toBe(200);
      expect(r.body.kind).toBe('register_record');
      expect(Array.isArray(r.body.link_groups)).toBe(true);
      expect(r.body.related).toEqual([]);
    }
    const site = await db.query(`SELECT id FROM sites LIMIT 1`);
    if (site.rows[0]) {
      const s = await api.call('get', `/entities/site/${site.rows[0].id}/page`);
      expect(s.status).toBe(200);
      expect(Array.isArray(s.body.related)).toBe(true);
    }
  });

  it('refuses an unknown kind or id, and a person without the module right gets 403 or 404', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('get', '/entities/nope_kind/00000000-0000-4000-8000-000000000001/page')).status).toBe(422);
    expect((await api.call('get', '/entities/site/not-a-uuid/page')).status).toBe(422);
    const site = await db.query(`SELECT id FROM sites LIMIT 1`);
    if (site.rows[0]) {
      const a = await actor(app, db, { grants: [['quality', 'view']] });
      expect([403, 404]).toContain((await a.api.call('get', `/entities/site/${site.rows[0].id}/page`)).status);
    }
  });
});
