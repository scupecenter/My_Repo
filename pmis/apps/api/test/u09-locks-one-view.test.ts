import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 4814 (U-09): locks_open lists every open lock of the four lock stores and the Open sites; lock_set sends to the existing door, with its rights. Rolled-back transactions. */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE pmis_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };

describe('locks_open and lock_set (4814)', () => {
  it('an entity lock set through lock_set shows in locks_open and clears with the same door', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'U09' });
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    await as(adminId);
    if (plan) {
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, true, 'u09 probe')`, [plan.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'daily_plan' AND target = $1`, [plan.id])).rows[0].n).toBe(1);
      await db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, false, 'u09 probe done')`, [plan.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM locks_open WHERE kind = 'daily_plan' AND target = $1`, [plan.id])).rows[0].n).toBe(0);
    }
    expect(site.id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('refuses an unknown kind, and a person without the right is refused by the existing door', async () => {
    await db.query('BEGIN');
    await as(adminId);
    await expect(db.query(`SELECT lock_set('nope', gen_random_uuid(), NULL, true, 'x')`)).rejects.toBeTruthy();
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    const plan = (await db.query(`SELECT id FROM daily_plans LIMIT 1`)).rows[0] as { id: string } | undefined;
    await as(userId);
    if (plan) await expect(db.query(`SELECT lock_set('daily_plan', $1::uuid, NULL, true, 'u09 probe')`, [plan.id])).rejects.toBeTruthy();
    await db.query('ROLLBACK');
  });
});
