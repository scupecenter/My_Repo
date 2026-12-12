import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10442 (migration 10442, C4-3): lock management — bulk, stats, stale.
 * Direct database calls in rolled-back transactions (the u09 pattern).
 */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE sham_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };
const plans = async () => (await db.query(`SELECT id FROM daily_plans LIMIT 2`)).rows as { id: string }[];

describe('lock management (10442)', () => {
  it('the bulk settings default to 100 records, and round-trip with If-Match', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const s = (await db.query(`SELECT lock_bulk_settings_json() AS j`)).rows[0].j as { max_records: number; stale_review_days: number; version: number };
    expect(s.max_records).toBe(100);
    expect(s.stale_review_days).toBe(90);
    const after = (await db.query(`SELECT admin_set_lock_bulk_settings('{"max_records": 50}'::jsonb, 'smaller batches', $1::int) AS j`, [s.version])).rows[0].j as { max_records: number; version: number };
    expect(after.max_records).toBe(50);
    expect(after.version).toBe(s.version + 1);
    await expect(db.query(`SELECT admin_set_lock_bulk_settings('{"max_records": 0}'::jsonb, 'too small', $1::int) AS j`, [after.version])).rejects.toBeTruthy();
    await expect(db.query(`SELECT admin_set_lock_bulk_settings('{"max_records": 50}'::jsonb, 'stale', $1::int) AS j`, [s.version])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('a bulk lock applies to every record with one bulk_action_id, and a bulk unlock frees them', async () => {
    await db.query('BEGIN');
    const ps = await plans();
    if (ps.length < 2) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    const res = (await db.query(`SELECT lock_bulk_set('daily_plan', ARRAY[$1::uuid, $2::uuid], true, 'freeze both plans') AS j`, [ps[0].id, ps[1].id])).rows[0].j as { bulk_action_id: string; applied: { id: string }[]; failed: unknown[] };
    expect(res.applied).toHaveLength(2);
    expect(res.failed).toEqual([]);
    expect(res.bulk_action_id).toMatch(/^[0-9a-f-]{36}$/);
    const stats = (await db.query(`SELECT lock_stats() AS j`)).rows[0].j as { total_open: number };
    expect(stats.total_open).toBeGreaterThanOrEqual(2);
    const back = (await db.query(`SELECT lock_bulk_set('daily_plan', ARRAY[$1::uuid, $2::uuid], false, 'thaw both plans') AS j`, [ps[0].id, ps[1].id])).rows[0].j as { applied: { id: string }[] };
    expect(back.applied).toHaveLength(2);
    await db.query('ROLLBACK');
  });

  it('a bulk action with one bad record is refused whole, and nothing is applied', async () => {
    await db.query('BEGIN');
    const ps = await plans();
    if (ps.length < 2) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await db.query(`SELECT ent_lock_set('daily_plan', $1::uuid, true, 'already frozen')`, [ps[0].id]);
    await expect(db.query(`SELECT lock_bulk_set('daily_plan', ARRAY[$1::uuid, $2::uuid], true, 'freeze both') AS j`, [ps[0].id, ps[1].id])).rejects.toBeTruthy();
    const still = (await db.query(`SELECT count(*)::integer AS n FROM entity_locks WHERE target_kind = 'daily_plan' AND target_id = $1::uuid AND unlocked_at IS NULL`, [ps[1].id])).rows[0] as { n: number };
    expect(still.n).toBe(0);
    await db.query('ROLLBACK');
  });

  it('the stale list finds an open lock at age zero, and the alert tick reports it', async () => {
    await db.query('BEGIN');
    const ps = await plans();
    if (!ps.length) { await db.query('ROLLBACK'); return; }
    await as(adminId);
    await db.query(`SELECT ent_lock_set('daily_plan', $1::uuid, true, 'frozen for audit')`, [ps[0].id]);
    const stale = (await db.query(`SELECT lock_stale_list(0) AS j`)).rows[0].j as { stale: { kind: string }[] };
    expect(stale.stale.some((s) => s.kind === 'daily_plan')).toBe(true);
    const tick = (await db.query(`SELECT lock_stale_alert_tick() AS j`)).rows[0].j as { stale: number; notified: number };
    expect(tick.stale).toBeGreaterThanOrEqual(1);
    expect(typeof tick.notified).toBe('number');
    await db.query('ROLLBACK');
  });
});
