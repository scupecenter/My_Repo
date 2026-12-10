import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 5134 (D30): Uplink Site and LOS Result are calculated (rf_design_calc); the approved RF & Design fills an empty sites.uplink_site only. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const rec = async (key: string, siteId: string, data: Record<string, unknown>, state = 'approved'): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data)
     VALUES (gen_random_uuid(), 1, $1, $2, 7, $3, true, $4::jsonb) RETURNING id`,
    [key, siteId, state, JSON.stringify(data)],
  )).rows[0].id as string;
const calc = async (id: string): Promise<{ uplink_site: string | null; los_result: string | null }> => {
  await beginAs(db, adminId);
  return (await db.query('SELECT rf_design_calc(ARRAY[$1::uuid]) -> $1 AS j', [id])).rows[0].j;
};

describe('rf_design_calc (5134)', () => {
  it('reads the far-end as the Uplink Site, N/A and empty as none, and the LOS Check of the selected candidate only', async () => {
    const site = await makeSite(db);
    const rf = await rec('rf_design', site.id, { mw_far_end_site: 'FAR-1' });
    expect((await calc(rf)).uplink_site).toBe('FAR-1');
    expect((await calc(rf)).los_result).toBeNull();
    await rec('acquisition', site.id, { selected: 'No', mw_los_check: 'Fail' });
    expect((await calc(rf)).los_result).toBeNull();
    await rec('acquisition', site.id, { selected: 'Yes', mw_los_check: 'Pass' });
    expect((await calc(rf)).los_result).toBe('Pass');
    const na = await rec('rf_design', (await makeSite(db)).id, { mw_far_end_site: 'N/A' });
    expect((await calc(na)).uplink_site).toBeNull();
  });
  it('As-Built shows the far-end of the approved RF & Design of its site', async () => {
    const site = await makeSite(db);
    const ab = await rec('as_built', site.id, {});
    expect((await calc(ab)).uplink_site).toBeNull();
    await rec('rf_design', site.id, { mw_far_end_site: 'FAR-2' });
    expect((await calc(ab)).uplink_site).toBe('FAR-2');
    expect((await calc(ab)).los_result).toBeNull();
  });

  it('the rf_design_calc door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['rf_design_calc(ARRAY[gen_random_uuid()])']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
