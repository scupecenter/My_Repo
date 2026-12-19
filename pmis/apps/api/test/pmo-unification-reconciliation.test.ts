import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12621 (Master decision 397): manual items and reconciliation is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770121)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770121)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification manual items and reconciliation (12621)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('ps_manual_values','ps_manual_plans','pmo_reconciliation_runs')`,
    );
    // All three tables exist on main (ps_manual_values, ps_manual_plans,
    // pmo_reconciliation_runs), so migration 12621 must have added every
    // linkage column to each of them; a missing table is a failure.
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
    expect(present.rows).toHaveLength(3);
  });
});
