import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 4381 (dashboard speed): dash_build_tasks ANALYZEs the temp table _dtask after its index, so the sections that read it are planned
 * with statistics. Checked against a real database: after a dash_core call that builds the task sections, the temp table has planner statistics
 * (reltuples 0 or more; an unanalyzed table has -1). Runs inside a transaction that is rolled back.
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

describe('dashboard task build statistics (4381)', () => {
  it('_dtask is created with its index and analyzed before the sections read it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(`SELECT dash_core(cal_today(), NULL, NULL, NULL, NULL, NULL, true, NULL, ARRAY['sla'], NULL, 'none', NULL, true)`);
    const r = await db.query(`SELECT reltuples::int AS n, relhasindex AS i FROM pg_class WHERE oid = 'pg_temp._dtask'::regclass`);
    expect(r.rows[0].i).toBe(true);
    expect(r.rows[0].n).toBeGreaterThanOrEqual(0); // -1 would mean the planner has no statistics
    await db.query('ROLLBACK');
  });
});
