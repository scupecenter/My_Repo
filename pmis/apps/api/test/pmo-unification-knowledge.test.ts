import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12634 (Master decision 397): forms, media and knowledge is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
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

describe('PMO unification forms, media and knowledge (12634)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('wiki_pages')`,
    );
    // On a carrier base that predates a table the guarded migration is a no-op for it;
    // once the carrier restacks on main the table exists and every linkage column must be there.
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
    // wiki_pages exists on any base that carries migration 4250; the guarded
    // no-op case is only for a stacked base that predates it.
    if (present.rows.length) {
      const con = await db.query(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
          WHERE conname = 'wiki_pages_pmo_linkage_check'
            AND conrelid = 'public.wiki_pages'::regclass`,
      );
      expect(con.rows).toHaveLength(1);
      for (const col of ['project_ref', 'plan_item_ref', 'pmo_request_ref', 'responsible_ref', 'due_date']) {
        expect(con.rows[0].def).toContain(col);
      }
    }
  });

  it('refuses a partial mandatory linkage and accepts a complete one', async () => {
    const present = await db.query(
      `SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'wiki_pages'`,
    );
    if (!present.rows.length) return; // stacked base predating 4250: guarded no-op
    await db.query('BEGIN');
    try {
      await expect(
        db.query(
          `INSERT INTO public.wiki_pages (team, title, slug, project_ref)
           VALUES ('pmo-test', 'partial linkage', 'pmo-partial-linkage-test', 'P-1')`,
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      const ok = await db.query(
        `INSERT INTO public.wiki_pages
           (team, title, slug, project_ref, plan_item_ref, pmo_request_ref, responsible_ref, due_date)
         VALUES ('pmo-test', 'complete linkage', 'pmo-complete-linkage-test',
                 'P-1', 'PLAN-1', 'REQ-1', 'RESP-1', DATE '2027-01-31')
         RETURNING id`,
      );
      expect(ok.rows).toHaveLength(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
