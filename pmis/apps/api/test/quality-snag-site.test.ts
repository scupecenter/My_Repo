import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** F5 (migration 0882): a Quality inspection can only name a snag of its own site. Checked on insert and when snag_id or site_id changes; old rows are not touched. */
let db: PgClient;
const ids: Record<string, string> = {};

beforeAll(async () => {
  db = await superDb();
  const a = await makeSite(db, 5), b = await makeSite(db, 5);
  ids.a = a.id; ids.b = b.id;
  const admin = (await db.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id as string;
  const st = await db.query(`INSERT INTO snag_types (code, name_en) VALUES ($1, 'F5 snag') RETURNING id`, [`F5${randomUUID().slice(0, 5).toUpperCase()}`]);
  for (const k of ['a', 'b']) {
    ids[`snag_${k}`] = (await db.query(`INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by) VALUES ($1, 5, $2, 'TE', 'f5', $3) RETURNING id`, [ids[k], st.rows[0].id, admin])).rows[0].id;
  }
});
afterAll(async () => { await db.end(); });

const insert = (site: string, snag: string | null) => db.query(`INSERT INTO quality_inspections (record_code, record_type, site_id, region_id, snag_id) VALUES ('QI-' || substr(gen_random_uuid()::text, 1, 8), 'snag', $1, 5, $2) RETURNING id`, [site, snag]);

describe('quality inspection snag site (0882)', () => {
  it('accepts a snag of the same site and no snag', async () => {
    expect((await insert(ids.a!, ids.snag_a!)).rowCount).toBe(1);
    expect((await insert(ids.a!, null)).rowCount).toBe(1);
  });
  it('refuses a snag of another site, on insert and on change of snag_id', async () => {
    await expect(insert(ids.a!, ids.snag_b!)).rejects.toThrow();
    const ok = (await insert(ids.a!, ids.snag_a!)).rows[0].id as string;
    await expect(db.query(`UPDATE quality_inspections SET snag_id = $2 WHERE id = $1`, [ok, ids.snag_b])).rejects.toThrow();
  });
  it('does not touch a row that already disagrees until snag_id or site_id changes', async () => {
    const id = (await insert(ids.a!, ids.snag_a!)).rows[0].id as string;
    await db.query(`ALTER TABLE quality_inspections DISABLE TRIGGER b_quality_snag_site`);
    try { await db.query(`UPDATE quality_inspections SET snag_id = $2 WHERE id = $1`, [id, ids.snag_b]); } finally { await db.query(`ALTER TABLE quality_inspections ENABLE TRIGGER b_quality_snag_site`); }
    expect((await db.query(`UPDATE quality_inspections SET status = 'x' WHERE id = $1`, [id])).rowCount).toBe(1);
    expect(Number((await db.query(`SELECT quality_snag_site_report() AS n`)).rows[0].n)).toBeGreaterThanOrEqual(1);
    await db.query(`UPDATE quality_inspections SET snag_id = NULL WHERE id = $1`, [id]);
  });
});
