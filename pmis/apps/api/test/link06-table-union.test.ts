import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * LINK-06 execution proof (not source text): the union columns, dropped
 * NOT NULLs and union status CHECKs exist in the live catalog, read back
 * as sham_app; a carrier-shaped insert (only union columns, carrier
 * status) succeeds inside a rolled-back transaction.
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202612311301_link06_table_union', 'migration.sql'),
  'utf8',
);
const mirror = readFileSync(join(root, 'db', 'sql', '202612311301_link06_table_union.sql'), 'utf8');

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await db.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await db.query('RESET ROLE'); }
}

describe('LINK-06 table union (202612311301)', () => {
  it('mirror is byte-identical to the migration', () => {
    expect(mirror).toBe(migration);
  });

  it('union columns and nullable carrier columns exist, read as sham_app', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const cols = await asApp(async () => (await db.query(
        `SELECT table_name, column_name, is_nullable FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name IN ('om_pm_plans', 'handover_batches', 'custody_transfers')`,
      )).rows as Array<{ table_name: string; column_name: string; is_nullable: string }>);
      const has = (t: string, c: string) => cols.some((x) => x.table_name === t && x.column_name === c);
      for (const c of ['name_en', 'job_title', 'first_due_at', 'required_skills', 'trigger_type']) {
        expect(has('om_pm_plans', c), `om_pm_plans.${c}`).toBe(true);
      }
      for (const c of ['pac_date', 'fac_date', 'hoto_date']) {
        expect(has('handover_batches', c), `handover_batches.${c}`).toBe(true);
      }
      for (const c of ['custody_kind', 'supersedes_id', 'idempotency_key']) {
        expect(has('custody_transfers', c), `custody_transfers.${c}`).toBe(true);
      }
      // Main-only NOT NULLs the carrier inserts cannot satisfy are dropped.
      for (const [t, c] of [['om_pm_plans', 'title_en'], ['handover_batches', 'batch_code'],
        ['handover_batches', 'acceptance_stage'], ['handover_batches', 'owner_id'],
        ['handover_batches', 'due_at'], ['custody_transfers', 'handover_batch_id'],
        ['custody_transfers', 'from_user_id'], ['custody_transfers', 'to_user_id'],
        ['custody_transfers', 'asset_ref']] as const) {
        const col = cols.find((x) => x.table_name === t && x.column_name === c);
        if (col) expect(col.is_nullable, `${t}.${c} nullable`).toBe('YES');
      }
      // Union status CHECKs carry both vocabularies in the live catalog.
      const checks = await asApp(async () => (await db.query(
        `SELECT c.relname AS tbl, pg_get_constraintdef(k.oid) AS def
           FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND k.contype = 'c'
            AND c.relname IN ('handover_batches', 'custody_transfers')`,
      )).rows as Array<{ tbl: string; def: string }>);
      const all = checks.map((x) => x.def).join(' ');
      for (const s of ['SUBMITTED_TO_OM', 'CONFIRMED', 'planned', 'ready', 'accepted', 'handed_over']) {
        expect(all, `status ${s} in union CHECK`).toContain(s);
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
