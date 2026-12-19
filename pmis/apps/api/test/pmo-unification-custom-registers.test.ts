import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12637 (Master decision 397): custom registers is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770123)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770123)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification custom registers (12637)', () => {
  it('marks every custom register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE rules->>'owner_unit' = 'PMO'
                AND rules->'pmo_unification'->>'one_register' = 'true'
                AND rules->'pmo_unification'->>'project_filtered_view' = 'true')::int AS marked
       FROM register_definitions WHERE is_custom`,
    );
    expect(d.rows[0].marked).toBe(d.rows[0].total);
  });

  it('stamps new custom registers PMO-owned at write time', async () => {
    const t = await db.query(
      `SELECT tgname FROM pg_trigger
       WHERE tgname = 'trg_pmo_unification_custom_register' AND NOT tgisinternal`,
    );
    expect(t.rows).toHaveLength(1);
    // Exercise the trigger, not only its existence: nulling rules on a custom
    // register inside a rolled-back transaction must re-stamp it PMO-owned
    // (the NULL path is the one the backfill coalesce also guards).
    await db.query('BEGIN');
    try {
      const u = await db.query(
        `UPDATE register_definitions SET rules = NULL
          WHERE register_key = (SELECT register_key FROM register_definitions WHERE is_custom LIMIT 1)
          RETURNING rules->>'owner_unit' AS owner,
                    rules->'pmo_unification'->>'one_register' AS one_register`,
      );
      if (u.rows.length > 0) {
        expect(u.rows[0].owner).toBe('PMO');
        expect(u.rows[0].one_register).toBe('true');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
