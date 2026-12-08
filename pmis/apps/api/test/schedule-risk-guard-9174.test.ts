import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 9174 (BR4, P-L33): schedule_risk_site_guard refuses an unknown site and a site outside the caller's
 * scope with the same error, and lets an in-scope caller through. Rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
let outsiderId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  outsiderId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

describe('schedule risk guard 9174', () => {
  it('in scope passes; unknown site and out of scope are refused alike', async () => {
    await db.query('BEGIN');
    try {
      const fails = async (run: () => Promise<unknown>) => {
        await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(/action_forbidden/); await db.query('ROLLBACK TO s');
      };
      const site = (await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
         SELECT 'ZZ-SR-9174', 'sr guard test', 1, id, now() FROM workflow_definitions ORDER BY version LIMIT 1 RETURNING id`)).rows[0].id;
      await beginAs(db, adminId);
      await db.query('SELECT schedule_risk_site_guard($1::uuid)', [site]);
      await fails(() => db.query('SELECT schedule_risk_site_guard(gen_random_uuid())'));
      await beginAs(db, outsiderId);
      await fails(() => db.query('SELECT schedule_risk_site_guard($1::uuid)', [site]));
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
