import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** HELD-SNAG-1 (migration 9201): the Quality register carries an optional snag_id; a version in entry must name an existing, not cancelled snag of its own site. */
const REGION = 5;
let db: PgClient;
let adminId: string;
const ids: Record<string, string> = {};

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  const a = await makeSite(db, REGION), b = await makeSite(db, REGION);
  ids.a = a.id; ids.b = b.id;
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'H1 snag') RETURNING id`, [`H1${randomUUID().slice(0, 5).toUpperCase()}`]);
  const snag = async (site: string, status: string) => (await db.query(`INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by, status) VALUES ($1, $2, $3, 'TE', 'h1', $4, $5::"SnagStatus") RETURNING id`, [site, REGION, st.rows[0].id, adminId, status])).rows[0].id as string;
  ids.snag_a = await snag(ids.a, 'open');
  ids.snag_b = await snag(ids.b, 'open');
  ids.snag_x = await snag(ids.a, 'cancelled');
});
afterAll(async () => { await db.end(); });

const insert = (data: Record<string, unknown>, state = 'entry') => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), 'quality', 'snag', $1, $2, false, true, $3, 1, 3, 0, $4, $5::jsonb) RETURNING id`,
  [ids.a, REGION, state, adminId, JSON.stringify(data)]);

describe('quality register snag_id (9201)', () => {
  it('is in the catalogue as an optional field', async () => {
    const r = await db.query(`SELECT required, field_type FROM register_fields WHERE register_key = 'quality' AND code = 'snag_id'`);
    expect(r.rows).toEqual([{ required: false, field_type: 'text' }]);
  });
  it('accepts a snag of the same site, and no snag', async () => {
    expect((await insert({ snag_id: ids.snag_a })).rowCount).toBe(1);
    expect((await insert({})).rowCount).toBe(1);
    expect((await insert({ snag_id: '' })).rowCount).toBe(1);
  });
  it('refuses a bad id, a missing snag, a cancelled snag and a snag of another site', async () => {
    await expect(insert({ snag_id: 'nope' })).rejects.toThrow();
    await expect(insert({ snag_id: randomUUID() })).rejects.toThrow();
    await expect(insert({ snag_id: ids.snag_x })).rejects.toThrow();
    await expect(insert({ snag_id: ids.snag_b })).rejects.toThrow();
  });
  it('does not check a version that is not in entry', async () => {
    expect((await insert({ snag_id: ids.snag_b }, 'approved')).rowCount).toBe(1);
  });
});
