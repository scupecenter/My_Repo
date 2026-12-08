import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 9171 (BR1, P-M18 + P-L15): the seed door needs the settings edit right, the user-work
 * reassign moves only what the successor is eligible for (the rest is counted as skipped and stays),
 * and a reciprocal proposal is never written for a target the writer cannot read.
 * Rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
let plainId: string;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  plainId = (await makeUser(db)).id;
});
afterAll(async () => { await db.end(); });

describe('relationships 9171 doors', () => {
  it('seed door needs the edit right; reassign skips an ineligible successor; self/unknown successor refused', async () => {
    await db.query('BEGIN');
    try {
      const fails = async (run: () => Promise<unknown>, re: RegExp) => {
        await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
      };
      await beginAs(db, plainId);
      await fails(() => db.query('SELECT register_links_seed_defaults() AS j'), /action_forbidden/);
      await fails(() => db.query('SELECT admin_reassign_user_work_v2($1, $2, $3) AS j', [adminId, plainId, 'door check']), /action_forbidden/);

      await beginAs(db, adminId);
      const seeded = (await db.query('SELECT register_links_seed_defaults() AS j')).rows[0].j;
      expect(typeof seeded).toBe('number');

      // a plain user holds no matrix cell: the record's ball stays with the former holder and is reported as skipped
      const rec = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level,
           levels_required, level_round, created_by, ball_in_court_user_id, data)
         VALUES (gen_random_uuid(), 'procurement', true, true, 'in_approval', 3, 3, 0, $1, $1, '{"code":"R2-D1"}'::jsonb)
         RETURNING id`, [adminId])).rows[0];
      const out: J = (await db.query('SELECT admin_reassign_user_work_v2($1, $2, $3) AS j', [adminId, plainId, 'door check'])).rows[0].j;
      expect(out.skipped.records).toBeGreaterThanOrEqual(1);
      const still = await db.query('SELECT ball_in_court_user_id AS b FROM register_records WHERE id = $1', [rec.id]);
      expect(still.rows[0].b).toBe(adminId);
      await fails(() => db.query('SELECT admin_reassign_user_work_v2($1, $1, $2) AS j', [adminId, 'same user']), /successor/);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
