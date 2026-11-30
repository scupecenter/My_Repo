import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { makeSite, plainAdmin } from './wf-helpers';

/** L-A7: the roll-up counts of linked records (out = the link fields filled, in = records that point at this one). */
let app: NestExpressApplication;
let db: PgClient;
let admin: Awaited<ReturnType<typeof plainAdmin>>;
const TAG = randomBytes(3).toString('hex').toUpperCase();
const ZERO = '00000000-0000-4000-8000-000000000009';

beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('POST /registers/:key/link-counts', () => {
  it('refuses a malformed register key and a list of ids that is empty, not ids, or longer than 200', async () => {
    expect((await admin.api.call('post', '/registers/Bad-Key/link-counts', { entity_ids: [ZERO] })).status).toBe(422);
    expect((await admin.api.call('post', '/registers/issues/link-counts', { entity_ids: [] })).status).toBe(422);
    expect((await admin.api.call('post', '/registers/issues/link-counts', { entity_ids: ['x'] })).status).toBe(422);
    expect((await admin.api.call('post', '/registers/issues/link-counts', { entity_ids: Array.from({ length: 201 }, () => ZERO) })).status).toBe(422);
  });
  it('answers an empty map for ids that are not records of the register', async () => {
    const r = await admin.api.call('post', '/registers/issues/link-counts', { entity_ids: [ZERO] });
    expect(r.status).toBe(200);
    expect(r.body.counts).toEqual({});
  });
  it('counts a filled link field as out for the source and as in for the target', async () => {
    const link = (await db.query(`SELECT register_key, field_code, target_register FROM register_links WHERE is_active AND register_key <> target_register ORDER BY register_key, field_code LIMIT 1`)).rows[0] as
      { register_key: string; field_code: string; target_register: string } | undefined;
    expect(link, 'a seeded register link').toBeDefined();
    if (!link) return;
    const site = await makeSite(db, 1, { prefix: `LC${TAG}` });
    const ins = async (key: string, data: Record<string, string>) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, NULL, $2, 1, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id, entity_id`, [key, site.id, admin.user.id, JSON.stringify(data)])).rows[0] as { id: string; entity_id: string };
    const target = await ins(link.target_register, {});
    const source = await ins(link.register_key, { [link.field_code]: target.entity_id });
    const s = await admin.api.call('post', `/registers/${link.register_key}/link-counts`, { entity_ids: [source.entity_id] });
    expect(s.status).toBe(200);
    expect(s.body.counts[source.entity_id].out).toBeGreaterThanOrEqual(1);
    const t = await admin.api.call('post', `/registers/${link.target_register}/link-counts`, { entity_ids: [target.entity_id] });
    expect(t.status).toBe(200);
    expect(t.body.counts[target.entity_id].in).toBeGreaterThanOrEqual(1);
  });
});
