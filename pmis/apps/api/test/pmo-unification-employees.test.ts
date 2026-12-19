import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12616 (Master decision 397): staff registry, users and roles is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770116)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770116)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification staff registry, users and roles (12616)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('staff_registry')`,
    );
    expect(present.rows).toHaveLength(1);
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
  });
  it('allows an explicit PMO team instead of none', async () => {
    const c = await db.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conname = 'staff_registry_team_check'`,
    );
    expect(c.rows).toHaveLength(1);
    expect(c.rows[0].def).toContain('pmo');
    // The save door accepts the PMO team too, not only the check constraint and the API schema.
    const fn = await db.query(
      `SELECT pg_get_functiondef('public.people_save_staff(text,jsonb,text,integer)'::regprocedure) AS def`,
    );
    expect(fn.rows[0].def).toContain("'cw', 'te', 'both', 'none', 'pmo'");
  });
});
