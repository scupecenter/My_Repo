import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 4132 (links and relations gap 36): workload limits per person, saved and read back against a real database. Cases run inside a
 * transaction that is rolled back, so no setting or audit row stays in the shared database.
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

const get = () => db.query(`SELECT workload_limits_json() AS j`);
const save = (limits: unknown, reason = 'test', version: number | null = null) =>
  db.query(`SELECT admin_save_workload_limits($1::jsonb, $2, $3) AS j`, [JSON.stringify(limits), reason, version]);

/** A refused statement aborts the transaction, so each one runs in a savepoint that is rolled back. */
const refused = async (run: () => Promise<unknown>): Promise<void> => {
  await db.query('SAVEPOINT refusal');
  await expect(run()).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refusal');
};

describe('workload limits against the database (4132)', () => {
  it('the defaults are no limits', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(`DELETE FROM settings WHERE key = 'workload.limits'`);
    const j = (await get()).rows[0].j as Record<string, unknown>;
    expect(j.open_per_person).toBe(0);
    expect(j.late_per_person).toBe(0);
    expect(j.version).toBe(0);
    await db.query('ROLLBACK');
  });

  it('a save is read back, 0 switches a limit off, and the change is audited', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await save({ open_per_person: 10, late_per_person: 5 }, 'set the marks')).rows[0].j as Record<string, unknown>;
    expect(j.open_per_person).toBe(10);
    expect(j.late_per_person).toBe(5);
    expect((j.version as number) > 0).toBe(true);
    const j2 = (await save({ open_per_person: 0, late_per_person: 5 }, 'open has no limit')).rows[0].j as Record<string, unknown>;
    expect(j2.open_per_person).toBe(0);
    expect(j2.late_per_person).toBe(5);
    const audit = await db.query(`SELECT action, reason FROM audit_log WHERE action = 'workload_limits_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.reason).toBe('open has no limit');
    await db.query('ROLLBACK');
  });

  it('out-of-range, fractional and unknown keys are refused and change nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await save({ open_per_person: 10, late_per_person: 5 });
    for (const bad of [{ open_per_person: 501, late_per_person: 5 }, { open_per_person: 10, late_per_person: 201 }, { open_per_person: -1, late_per_person: 5 }, { open_per_person: 1.5, late_per_person: 5 }, { open_per_person: 10, late_per_person: 5, other_key: 1 }, { open_per_person: 10 }]) {
      await refused(() => save(bad));
    }
    const j = (await get()).rows[0].j as Record<string, unknown>;
    expect(j.open_per_person).toBe(10);
    expect(j.late_per_person).toBe(5);
    await db.query('ROLLBACK');
  });

  it('a stale version is refused and only an admin saves', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await save({ open_per_person: 12, late_per_person: 0 })).rows[0].j as { version: number };
    await refused(() => save({ open_per_person: 13, late_per_person: 0 }, 'stale', j.version + 5));
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    const plain = await makeUser(db);
    await beginAs(db, plain.id);
    await refused(() => save({ open_per_person: 1, late_per_person: 1 }));
    await refused(() => db.query(`SELECT workload_limits_get() AS j`));
    await db.query('ROLLBACK');
  });

  it('the read door answers an admin and refuses a call with no signed-in actor (4132)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await db.query(`SELECT workload_limits_get() AS j`)).rows[0].j as Record<string, unknown>;
    expect(j.open_per_person).toBeDefined();
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await refused(() => db.query(`SELECT workload_limits_get() AS j`));
    await db.query('ROLLBACK');
  });
});
