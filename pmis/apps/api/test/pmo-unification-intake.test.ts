import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 9493 (renumbered from 12622; Master decision 397): intake and intake review is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770122)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770122)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification intake and intake review (9493)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('intake_submissions','intake_staged')`,
    );
    // Both tables are in main (0730/1629, lexically before 9493), so the guarded
    // migration applies to both on a fresh database: neither may silently skip.
    expect(present.rows.map((r: { table_name: string }) => r.table_name).sort()).toEqual([
      'intake_staged',
      'intake_submissions',
    ]);
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
      // Mandatory linkage is all-or-none at the database (as in 9703/9704):
      // a partial linkage can never be written on either central table.
      const k = await db.query(
        `SELECT convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint
         WHERE conname = $1 AND conrelid = ('public.' || $2)::regclass AND contype = 'c'`,
        [`${row.table_name}_pmo_linkage_check`, row.table_name],
      );
      expect(k.rows).toHaveLength(1);
      expect(k.rows[0].convalidated).toBe(true);
      for (const col of ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref', 'due_date']) {
        expect(k.rows[0].def).toContain(col);
      }
    }
  });
});
