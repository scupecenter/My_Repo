import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 5133 (D33): Change Ready and ITP Ready of Readiness & Handover are calculated (readiness_controls), and the Quality Blocking rule
 * (quality_is_blocking) is the one the Dashboard health factor I reads. Records are inserted as the database owner; the reader runs as an admin.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const rec = async (key: string, siteId: string, data: Record<string, unknown>, state = 'approved', recordType: string | null = null): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, data)
     VALUES (gen_random_uuid(), 1, $1, $2, $3, 7, $4, true, $5::jsonb) RETURNING id`,
    [key, recordType, siteId, state, JSON.stringify(data)],
  )).rows[0].id as string;
const controls = async (id: string): Promise<{ change_ready: { ready: boolean; changes_in_flight: number }; itp_ready: { ready: boolean; hold_points: number; hold_points_open: number } }> => {
  await beginAs(db, adminId);
  return (await db.query('SELECT readiness_controls(ARRAY[$1::uuid]) -> ($1::text) AS j', [id])).rows[0].j;
};

describe('quality_is_blocking (5133)', () => {
  const b = async (data: Record<string, unknown>, type: string | null, state = 'entry') =>
    (await db.query('SELECT quality_is_blocking($1::jsonb, $2, $3) AS b', [JSON.stringify(data), type, state])).rows[0].b as boolean;
  it('blocks an unreleased Hold point, an open NCR, an open Major or Critical snag and a snag without a severity, and nothing closed, N/A, minor or voided', async () => {
    expect(await b({ point_type: 'Hold' }, 'itp')).toBe(true);
    expect(await b({ point_type: 'Hold', closed_date: '2026-12-01' }, 'itp')).toBe(false);
    expect(await b({ point_type: 'Witness' }, 'itp')).toBe(false);
    expect(await b({}, 'ncr')).toBe(true);
    expect(await b({ closed_date: '2026-12-01' }, 'ncr')).toBe(false);
    expect(await b({ severity: 'Major' }, 'snag')).toBe(true);
    expect(await b({ severity: 'Critical' }, 'snag')).toBe(true);
    expect(await b({}, 'snag')).toBe(true);
    expect(await b({ severity: 'Minor' }, 'snag')).toBe(false);
    expect(await b({ severity: 'Major', result: 'N/A' }, 'snag')).toBe(false);
    expect(await b({ severity: 'Major' }, 'snag', 'voided')).toBe(false);
    expect(await b({}, 'qc')).toBe(false);
  });
});

describe('readiness_controls (5133)', () => {
  it('ITP Ready needs every Hold point of the site released', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'RCI' });
    const ready = await rec('readiness_handover', site.id, {});
    expect((await controls(ready)).itp_ready).toEqual({ ready: true, hold_points: 0, hold_points_open: 0 });
    await rec('quality', site.id, { point_type: 'Hold', closed_date: '2026-12-01' }, 'approved', 'itp');
    expect((await controls(ready)).itp_ready).toEqual({ ready: true, hold_points: 1, hold_points_open: 0 });
    await rec('quality', site.id, { point_type: 'Hold' }, 'approved', 'itp');
    expect((await controls(ready)).itp_ready).toEqual({ ready: false, hold_points: 2, hold_points_open: 1 });
    await db.query('ROLLBACK');
  });

  it('Change Ready needs no change in flight, and an approved Cutover Window on a swap site', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'RCC' });
    const ready = await rec('readiness_handover', site.id, {});
    expect((await controls(ready)).change_ready.ready).toBe(true);
    await rec('change_control', site.id, { change_type: 'Scope Change' }, 'in_review');
    const c = (await controls(ready)).change_ready;
    expect(c.ready).toBe(false);
    expect(c.changes_in_flight).toBe(1);
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    const swap = await makeSite(db, 7, { prefix: 'RCS', scenario: 'hot_swap' });
    const sready = await rec('readiness_handover', swap.id, {});
    expect((await controls(sready)).change_ready.ready).toBe(false);
    await rec('change_control', swap.id, { change_type: 'Cutover Window', approval: 'Approved', approval_date: '2026-12-01' });
    expect((await controls(sready)).change_ready.ready).toBe(true);
    await rec('change_control', swap.id, { change_type: 'Cutover Rollback', approval: 'Approved', approval_date: '2026-12-02' });
    expect((await controls(sready)).change_ready.ready).toBe(false);
    await db.query('ROLLBACK');
  });

  it('the readiness_controls door refuses a session with no signed-in actor', async () => {
    const bare = await superDb();
    try {
      for (const call of ['readiness_controls(ARRAY[gen_random_uuid()])']) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/no signed-in actor/);
      }
    } finally {
      await bare.end();
    }
  });
});
