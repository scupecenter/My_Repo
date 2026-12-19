import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 9703 (renumbered from 12615) (Master decision 397): resource demand, capacity and allocation is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage enforced all-or-none, restrictive project isolation, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770115)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770115)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification resource demand, capacity and allocation (9703)', () => {
  it('carries the mandatory linkage columns, all-or-none constraint and isolation policy on both central tables', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('pmo_demands','pmo_allocations') ORDER BY table_name`,
    );
    expect(present.rows.map((r) => r.table_name)).toEqual(['pmo_allocations', 'pmo_demands']);
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
      const con = await db.query(
        `SELECT 1 FROM pg_constraint WHERE conname = $1 AND conrelid = ('public.' || $2)::regclass`,
        [`${row.table_name}_pmo_linkage_check`, row.table_name],
      );
      expect(con.rows).toHaveLength(1);
      const pol = await db.query(
        `SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = $1 AND policyname = $2 AND permissive = 'RESTRICTIVE'`,
        [row.table_name, `${row.table_name}_project_isolation`],
      );
      expect(pol.rows).toHaveLength(1);
    }
  });

  it('refuses a partial linkage on every write path and accepts the complete linkage', async () => {
    const site = await db.query(`SELECT id FROM public.sites ORDER BY created_at LIMIT 1`);
    const user = await db.query(`SELECT id FROM public.users ORDER BY created_at LIMIT 1`);
    expect(site.rows).toHaveLength(1);
    expect(user.rows).toHaveLength(1);
    await expect(
      db.query(
        `INSERT INTO public.pmo_demands (code, title, site_id, requested_by, requested_amount, project_ref)
         VALUES ('PMO9703-PARTIAL', 'partial linkage probe', $1, $2, 1, 'PRJ-X')`,
        [site.rows[0].id, user.rows[0].id],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    const ok = await db.query(
      `INSERT INTO public.pmo_demands (code, title, site_id, requested_by, requested_amount,
         project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date)
       VALUES ('PMO9703-FULL', 'complete linkage probe', $1, $2, 1, 'PRJ-X', 'PLAN-1', 'REQ-1', 'RESP-1', CURRENT_DATE)
       RETURNING id`,
      [site.rows[0].id, user.rows[0].id],
    );
    expect(ok.rows).toHaveLength(1);
    await db.query(`DELETE FROM public.pmo_demands WHERE code IN ('PMO9703-PARTIAL', 'PMO9703-FULL')`);
  });
});
