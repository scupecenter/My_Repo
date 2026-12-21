import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';

/** FR-2 (migration 0922): the link types, the one link store kept in step with the Register links fields, and the read of one record's links. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('record links', () => {
  it('lists the seeded link type with its count', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/link-types');
    expect(r.status).toBe(200);
    const t = r.body.items.find((x: any) => x.code === 'register_field');
    expect(t.from_kind).toBe('register_record');
    expect(typeof t.link_count).toBe('number');
  });

  it('a rename needs a reason and If-Match, is audited, and an unknown field or type is refused', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const cur = (await api.call('get', '/link-types')).body.items.find((k: any) => k.code === 'register_field');
    const h = { 'If-Match': `"${cur.version}"` };
    expect((await api.call('patch', '/settings/link-types/register_field', { name_en: 'Linked field' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/link-types/register_field', { reason: 'bad', source: 'manual' }, h)).status).toBe(422);
    expect((await api.call('patch', '/settings/link-types/nope', { reason: 'test no type', name_en: 'Nope' }, h)).status).toBe(404);
    const ok = await api.call('patch', '/settings/link-types/register_field', { reason: 'test rename', name_en: 'Linked field', name_ar: 'حقل مرتبط' }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.name_en).toBe('Linked field');
    expect((await api.call('patch', '/settings/link-types/register_field', { reason: 'test stale', name_en: 'Other' }, h)).status).toBe(412);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'link_type_update'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    await api.call('patch', '/settings/link-types/register_field', { reason: 'test restore', name_en: 'Register link field', name_ar: 'حقل ربط سجل' }, { 'If-Match': `"${ok.body.version}"` });
  });

  it('a person without the admin right cannot edit', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('patch', '/settings/link-types/register_field', { reason: 'test no right', name_en: 'X1' }, { 'If-Match': '"1"' })).status).toBe(403);
  });

  it('the store holds exactly the declared link fields that carry a record id (no row missing, none extra)', async () => {
    const want = await db.query(
      `SELECT count(*)::int AS n FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM register_records x WHERE x.state <> 'voided' ORDER BY x.entity_id, x.is_current DESC, x.version_no DESC) r
         JOIN register_links k ON k.register_key = r.register_key AND k.is_active
        WHERE (r.data ->> k.field_code) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    );
    const have = await db.query(`SELECT count(*)::int AS n FROM record_links WHERE link_type = 'register_field'`);
    expect(have.rows[0].n).toBe(want.rows[0].n);
  });

  it('the sync follows a change of the field and of the declaration', async () => {
    // Self-contained: its own declaration and records in a rolled-back transaction. Picking an arbitrary seeded
    // record is not safe: a declared field can carry a domain rule (issues.procurement_order_id must name an
    // approved, active order, 0195), so a made-up target id is refused there.
    const adminId = (await makeAdmin(db)).id;
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const site = await makeSite(db, 7, { prefix: 'RLK' });
      await db.query(`INSERT INTO register_links (register_key, field_code, target_register, same_site, label_fields, enforce, sort_order)
                      VALUES ('issues', 'record_link_test_id', 'risks', false, ARRAY['title'], false, 901)`);
      const insert = (key: string, state: string, data: Record<string, unknown>) => db.query(
        `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, NULL, $2, 7, false, true, $3, 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
        [key, site.id, state, adminId, JSON.stringify(data)]);
      const target = (await insert('risks', 'approved', { title: 'record link target' })).rows[0].entity_id as string;
      const rec = (await insert('issues', 'entry', {})).rows[0] as { id: string; entity_id: string };
      const count = async () => (await db.query(
        `SELECT count(*)::int AS n FROM record_links WHERE from_id = $1 AND to_id = $2 AND source_ref = 'issues.record_link_test_id'`,
        [rec.entity_id, target])).rows[0].n as number;
      expect(await count()).toBe(0);
      await db.query(`UPDATE register_records SET data = jsonb_set(data, ARRAY['record_link_test_id'], to_jsonb($2::text)) WHERE id = $1`, [rec.id, target]);
      expect(await count()).toBe(1);
      await db.query(`UPDATE register_records SET data = data - 'record_link_test_id' WHERE id = $1`, [rec.id]);
      expect(await count()).toBe(0);
      // the declaration itself: switching it off removes the link, switching it back on restores it
      await db.query(`UPDATE register_records SET data = jsonb_set(data, ARRAY['record_link_test_id'], to_jsonb($2::text)) WHERE id = $1`, [rec.id, target]);
      expect(await count()).toBe(1);
      await db.query(`UPDATE register_links SET is_active = false WHERE register_key = 'issues' AND field_code = 'record_link_test_id'`);
      expect(await count()).toBe(0);
      await db.query(`UPDATE register_links SET is_active = true WHERE register_key = 'issues' AND field_code = 'record_link_test_id'`);
      expect(await count()).toBe(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('reading the links of a record needs a known kind, a uuid and a record the caller can read', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    expect((await api.call('get', '/record-links?kind=nope&id=00000000-0000-4000-8000-000000000001')).status).toBe(422);
    expect((await api.call('get', '/record-links?kind=site&id=not-a-uuid')).status).toBe(422);
    expect((await api.call('get', '/record-links?kind=site&id=00000000-0000-4000-8000-000000000001')).status).toBe(404);
    const s = await db.query(`SELECT id FROM sites LIMIT 1`);
    if (s.rows[0]) {
      const ok = await api.call('get', `/record-links?kind=site&id=${s.rows[0].id}`);
      expect(ok.status).toBe(200);
      expect(Array.isArray(ok.body.items)).toBe(true);
    }
  });
});
