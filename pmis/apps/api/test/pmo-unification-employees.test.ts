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
    // The save door carries the mandatory linkage fields too, not only the table.
    for (const k of ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref', 'due_date']) {
      expect(fn.rows[0].def).toContain(k);
    }
  });
  it('enforces the mandatory linkage as all-or-nothing on every write', async () => {
    const c = await db.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conname = 'staff_registry_pmo_linkage_check'`,
    );
    expect(c.rows).toHaveLength(1);
    const stamp = Math.floor(Math.random() * 900000 + 100000);
    const row = (link: string) =>
      `INSERT INTO staff_registry (employee_id, name_en, name_ar, email, phone, position, team, region ${link ? ', project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date' : ''})
       VALUES ('${String(stamp).slice(0, 4)}', 'Link Test', 'اختبار الربط', 'link${stamp}@example.com',
               '+218 91 ${String(stamp).slice(0, 3)} ${String(stamp).slice(0, 4)}', 'Engineer', 'pmo', 'All' ${link})`;
    // Partial linkage (project only) is refused by the database itself.
    await db.query('BEGIN');
    await expect(db.query(row(`, 'PRJ-1', NULL, NULL, NULL, NULL`))).rejects.toMatchObject({ code: '23514' });
    await db.query('ROLLBACK');
    // Full linkage is accepted; clearing one field of it is refused.
    await db.query('BEGIN');
    await db.query(row(`, 'PRJ-1', 'PLAN-1', 'REQ-1', 'RESP-1', DATE '2027-01-31'`));
    await expect(
      db.query(`UPDATE staff_registry SET plan_item_ref = NULL WHERE email = 'link${stamp}@example.com'`),
    ).rejects.toMatchObject({ code: '23514' });
    await db.query('ROLLBACK');
  });
});
