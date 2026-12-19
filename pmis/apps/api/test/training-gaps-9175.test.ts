import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 9175 (BR5, P-L30): training_gaps(uuid) answers for the caller themself or for a person in a region the
 * caller can see; a caller with no region scope is refused for another person. Rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
let outsiderId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  outsiderId = (await makeUser(db, { assigned: false })).id;
});
afterAll(async () => { await db.end(); });

describe('training_gaps 9175', () => {
  it('self and in-scope pass; an out-of-scope caller is refused for another person', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const own = await db.query('SELECT training_gaps($1::uuid) AS g', [adminId]);
      expect(Array.isArray(own.rows[0].g)).toBe(true);
      const other = await db.query('SELECT training_gaps($1::uuid) AS g', [outsiderId]);
      expect(Array.isArray(other.rows[0].g)).toBe(true);
      await beginAs(db, outsiderId);
      await db.query('SAVEPOINT s');
      await expect(db.query('SELECT training_gaps($1::uuid) AS g', [adminId])).rejects.toThrow(/action_forbidden/);
      await db.query('ROLLBACK TO s');
      const self = await db.query('SELECT training_gaps($1::uuid) AS g', [outsiderId]);
      expect(Array.isArray(self.rows[0].g)).toBe(true);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
