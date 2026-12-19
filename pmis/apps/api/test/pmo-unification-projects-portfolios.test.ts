import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 9700 (Master decision 397, item 17; renumbered from 12626 so it sorts after 9643_pmo_projects_portfolio): projects and portfolios is one central PMO register,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770126)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770126)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification projects-portfolios (9700)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('projects','pmo_portfolios')`,
    );
    // Both tables exist on main; the guarded migration must have applied to both.
    expect(present.rows.map((r) => r.table_name).sort()).toEqual(['pmo_portfolios', 'projects']);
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

  it('enforces the mandatory linkage as all-or-nothing and preserves the table comment', async () => {
    for (const table of ['projects', 'pmo_portfolios']) {
      const c = await db.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = $1`,
        [`${table}_pmo_linkage_check`],
      );
      expect(c.rows).toHaveLength(1);
      for (const k of ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref', 'due_date']) {
        expect(c.rows[0].def).toContain(k);
      }
      const comment = await db.query(
        `SELECT obj_description(('public.' || $1)::regclass, 'pg_class') AS comment`,
        [table],
      );
      expect(comment.rows[0].comment).toContain('PMO register unification (decision 397)');
      // Partial linkage on a real row is refused by the database itself (rolled back).
      const any = await db.query(`SELECT 1 FROM public.${table} LIMIT 1`);
      if (any.rows.length) {
        await db.query('BEGIN');
        await expect(
          db.query(
            `UPDATE public.${table} SET project_ref = 'PRJ-1', plan_item_ref = NULL,
                    pmo_request_ref = NULL, responsible_ref = NULL, due_date = NULL
              WHERE ctid = (SELECT ctid FROM public.${table} LIMIT 1)`,
          ),
        ).rejects.toMatchObject({ code: '23514' });
        await db.query('ROLLBACK');
      }
    }
  });
});
