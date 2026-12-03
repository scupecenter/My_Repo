import { randomUUID } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** F5 (relations map), register form (3991): a Quality record can only name a snag of its own site. The rule runs in reg_validate_catalog when the record is saved; like the 0882 trigger it never touches old rows. */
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

type Err = { path: string; code: string; message: string };
const validate = async (site: string, snag: string | null): Promise<Err[]> => {
  const data: Record<string, unknown> = { record_code: `QI-${randomUUID().slice(0, 8)}` };
  if (snag) data.snag_id = snag;
  const rec = (await db.query(
    `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, state, is_current, version_no, data) VALUES (gen_random_uuid(), 'quality', 'qc', $1, 5, 'entry', true, 1, $2::jsonb) RETURNING id`,
    [site, JSON.stringify(data)],
  )).rows[0]!.id as string;
  return (await db.query(`SELECT public.reg_validate_catalog($1) AS errs`, [rec])).rows[0]!.errs as Err[];
};

describe('quality record snag site (F5, the register form of 0882)', () => {
  it('accepts a snag of the same site and no snag', async () => {
    expect((await validate(ids.a!, ids.snag_a!)).some((e) => e.code === 'snag_other_site')).toBe(false);
    expect((await validate(ids.a!, null)).some((e) => e.code === 'snag_other_site')).toBe(false);
  });
  it('refuses a snag of another site with the code and message of the old trigger', async () => {
    const errs = await validate(ids.a!, ids.snag_b!);
    expect(errs).toContainEqual({ path: '/data/snag_id', code: 'snag_other_site', message: 'The snag belongs to another site than this inspection.' });
  });
});
