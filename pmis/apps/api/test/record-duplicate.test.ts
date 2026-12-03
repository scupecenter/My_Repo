import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 0972 (R3-9 / E9): the registers.duplicate setting. reg_duplicate_policy_json is the read door for any signed-in user (with the default
 * max_copies 10, clamped 1-50); admin_set_reg_duplicate_policy validates the range, needs a reason of 3+ characters and an admin, rejects a stale version
 * and a repeat of the same value, and writes one audit row. The guarded key refuses a direct UPDATE. The copies themselves go through the normal create
 * path and are covered there.
 */
let db: PgClient;
let adminId: string;
let userId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
});
afterAll(async () => {
  await db.end();
});

const policy = () => db.query('SELECT reg_duplicate_policy_json() AS j');
const set = (maxCopies: number | null, reason: string | null = 'allow bigger batches', version: number | null = null) =>
  db.query('SELECT admin_set_reg_duplicate_policy($1::int, $2, $3::int) AS j', [maxCopies, reason, version]);

describe('record duplicate policy (0972)', () => {
  it('reads the policy, validates the change, and audits it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const before = (await policy()).rows[0]!.j as { max_copies: number; version: number; can_edit: boolean };
    expect(before.max_copies).toBeGreaterThanOrEqual(1);
    expect(before.max_copies).toBeLessThanOrEqual(50);
    expect(before.can_edit).toBe(true);
    await fails(() => set(25, null), /reason/i);
    await fails(() => set(0), /validation|invalid/i);
    await fails(() => set(51), /validation|invalid/i);
    const next = before.max_copies === 10 ? 12 : 10;
    const ok = await set(next, 'widen the duplicate dialog', before.version);
    const j = ok.rows[0]!.j as { max_copies: number; updated_by: { id: string } | string | null };
    expect(j.max_copies).toBe(next);
    await fails(() => set(next), /transition|already/i);
    await fails(() => set(10, 'again', j === null ? null : before.version + 99), /precondition/i);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reg_duplicate_policy_update'`);
    expect(audit.rows[0]!.n).toBeGreaterThanOrEqual(1);
    await fails(() => db.query(`UPDATE settings SET value = '{"max_copies": 7}'::jsonb WHERE key = 'registers.duplicate'`), /guard|protected|function/i);
    await db.query('ROLLBACK');
  });

  it('refuses a user who is not an admin', async () => {
    await db.query('BEGIN');
    await beginAs(db, userId);
    await db.query('SAVEPOINT s');
    await expect(set(20)).rejects.toThrow();
    await db.query('ROLLBACK TO s');
    await db.query('ROLLBACK');
  });
});
