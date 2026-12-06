import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { createRec, team } from './reg-helpers';

/**
 * Migration 4242 (I-4): workload / capacity per person + time tracking on records. Time on tasks stays in 1452; the per-person view and
 * record estimates/logged time are new. The record is created through the API; the SQL doors run as the entry user and as an admin.
 */
const KEY = 'WKLD';
const MODULE = 'CW';
const REGION = 7;
const PROC = { scope: 'CW', delivery: 'Outsourced', pr_no: 'PR-W1', pr_date: '2026-01-05', order_status: 'Open' };
let db: PgClient;
let app: Awaited<ReturnType<typeof startApp>>;

beforeAll(async () => {
  db = await superDb();
  app = await startApp();
});
afterAll(async () => { await app.close(); await db.end(); });

describe('workload and record time (4242)', () => {
  it('estimates, logs and deletes record time; the summary and the workload view agree', async () => {
    const t = await team(app, db, KEY, MODULE, REGION);
    const rec = await createRec(app, t, 'procurement', PROC);
    const entity = rec.entity_id as string;
    await beginAs(db, t.entry.user.id);
    const est = await db.query(`SELECT public.record_estimate_set($1::uuid, 600, 'planned') AS r`, [entity]);
    expect(est.rows[0].r.estimate_minutes).toBe(600);
    await db.query(`SELECT public.record_time_set($1::uuid, '2026-01-05'::date, 120, 'site visit')`, [entity]);
    await db.query(`SELECT public.record_time_set($1::uuid, '2026-01-06'::date, 60, 'review')`, [entity]);
    const sum = (await db.query(`SELECT public.record_time_summary($1::uuid) AS r`, [entity])).rows[0].r;
    expect(sum.estimate_minutes).toBe(600);
    expect(sum.logged_minutes).toBe(180);
    expect(sum.remaining_minutes).toBe(420);
    await expect(db.query(`SELECT public.record_time_set($1::uuid, '2026-01-07'::date, 2000)`, [entity])).rejects.toThrow(/./);
    await expect(db.query(`SELECT public.record_time_set($1::uuid, current_date + 1, 60)`, [entity])).rejects.toThrow(/./);
    await db.query(`SELECT public.record_time_set($1::uuid, '2026-01-06'::date, 0)`, [entity]);
    const sum2 = (await db.query(`SELECT public.record_time_summary($1::uuid) AS r`, [entity])).rows[0].r;
    expect(sum2.logged_minutes).toBe(120);
    expect(sum2.remaining_minutes).toBe(480);
    await beginAs(db, t.admin.user.id);
    const wl = (await db.query(`SELECT public.workload_summary('2026-01-05'::date, '2026-01-11'::date, 7) AS r`)).rows[0].r;
    expect(wl.capacity_minutes_per_week).toBeGreaterThan(0);
    const mine = wl.people.find((p: any) => p.person_id === t.entry.user.id);
    expect(mine).toBeDefined();
    expect(mine.logged_minutes).toBeGreaterThanOrEqual(120);
    expect(['ok', 'tight', 'over']).toContain(mine.status);
    // my own rows, so the test DB does not keep them
    await db.query(`DELETE FROM public.record_time_entries WHERE entity_id = $1::uuid`, [entity]);
    await db.query(`DELETE FROM public.record_estimates WHERE entity_id = $1::uuid`, [entity]);
  });
});
