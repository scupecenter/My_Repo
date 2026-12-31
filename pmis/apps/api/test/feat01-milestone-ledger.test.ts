import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312301_feat01_milestone_ledger.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312301_feat01_milestone_ledger/migration.sql'),
  'utf8');
const service = readFileSync(
  join(root, 'apps/api/src/pmo-tail/pmo-tail.service.ts'), 'utf8');

describe('FEAT-01 paid milestone reaches the ledger', () => {
  it('migration and mirror are byte-identical', () => {
    expect(mirror).toBe(sql);
  });

  it('widens the source CHECK before posting payment_milestone', () => {
    expect(sql).toContain("'invoice','advance','manual','payment_milestone'");
    expect(sql.indexOf('pmo_ledger_entries_source_check'))
      .toBeLessThan(sql.indexOf("VALUES ('payment_milestone'"));
  });

  it('inserts the real ledger columns, never reference/entry_kind', () => {
    expect(sql).toContain('(source, entry_ref, entry_date, amount, currency, description, project_id, created_by)');
    expect(sql).not.toContain('(reference, amount, currency, entry_kind');
  });

  it('has no silent exception handler: failure raises and rolls back', () => {
    expect(sql).not.toContain('EXCEPTION WHEN OTHERS');
    expect(sql).toContain('ledger entry for payment milestone');
    expect(sql).toContain('pmo_milestone_transition_and_post');
  });

  it('is idempotent: one row per source+reference, repeat creates none', () => {
    expect(sql).toContain('ON CONFLICT (source, entry_ref) DO NOTHING');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS pmo_ledger_entries_source_ref');
  });

  it('backfills orphaned links and reconciles both ways daily (seeded OFF)', () => {
    expect(sql).toContain('backfill FEAT-01');
    expect(sql).toContain('pmo_milestone_ledger_reconcile');
    expect(sql).toContain("'milestone_ledger_reconcile'");
    expect(sql).toContain("'daily', false");
  });

  it('definer doors are revoked from PUBLIC, RLS forced on links', () => {
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
  });

  it('ledger carries project_id from the milestone site (sole owner)', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS project_id uuid');
    expect(sql).toContain('pmo_ledger_entries_project');
    expect(sql).toContain('SELECT s.project_id INTO proj FROM public.sites s');
    expect(sql).toContain("'project_id', proj");
  });

  it('API pay path uses the one transition+post door', () => {
    expect(service).toContain('pmo_milestone_transition_and_post');
    expect(service).toContain('ledger_posted');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-01 execution proof as sham_app', () => {
  it('paid milestone posts exactly one ledger row, idempotent, reconcile ok, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      let node = (await execDb.query(
        `SELECT id FROM public.pmo_wbs_nodes WHERE payment_status = 'paid'
           AND payment_amount > 0 AND payment_currency ~ '^[A-Z]{3}$' LIMIT 1`)).rows[0];
      if (!node) {
        const cols = (await execDb.query(
          `SELECT column_name, data_type FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'pmo_wbs_nodes'
              AND is_nullable = 'NO' AND column_default IS NULL`)).rows as Array<{ column_name: string; data_type: string }>;
        const names = cols.map((c) => c.column_name);
        const vals = cols.map((c) => c.column_name === 'payment_status' ? 'paid'
          : c.column_name === 'payment_amount' ? 123.45
          : c.column_name === 'payment_currency' ? 'LYD'
          : c.data_type.includes('int') || c.data_type === 'numeric' ? 1
          : c.data_type === 'boolean' ? false
          : c.data_type === 'uuid' ? execAdmin.user.id
          : c.data_type.includes('date') || c.data_type.includes('timestamp') ? '2027-01-01'
          : c.data_type === 'jsonb' ? '{}' : 'exec');
        node = (await execDb.query(
          `INSERT INTO public.pmo_wbs_nodes (${names.join(',')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals)).rows[0];
        await execDb.query(
          `UPDATE public.pmo_wbs_nodes SET payment_status = 'paid', payment_amount = 123.45, payment_currency = 'LYD' WHERE id = $1`, [node.id]);
      }
      const first = await asApp(async () => (await execDb.query(
        `SELECT public.pmo_milestone_post_ledger($1::uuid) AS j`, [node.id])).rows[0].j);
      expect(first.posted).toBe(true);
      const second = await asApp(async () => (await execDb.query(
        `SELECT public.pmo_milestone_post_ledger($1::uuid) AS j`, [node.id])).rows[0].j);
      expect(second.posted).toBe(true);
      expect(second.ledger_entry_id).toBe(first.ledger_entry_id);
      const rows = (await execDb.query(
        `SELECT count(*)::int AS n FROM public.pmo_ledger_entries
          WHERE source = 'payment_milestone' AND entry_ref = $1`, [first.ledger_ref])).rows[0].n;
      expect(rows).toBe(1);
      const proj = (await execDb.query(
        `SELECT e.project_id AS ledger_project, s.project_id AS site_project
           FROM public.pmo_ledger_entries e
           JOIN public.pmo_wbs_nodes n ON n.id = $1
           JOIN public.sites s ON s.id = n.site_id
          WHERE e.source = 'payment_milestone' AND e.entry_ref = $2`,
        [node.id, first.ledger_ref])).rows[0];
      expect(proj.ledger_project).toBe(proj.site_project);
      expect(first.project_id).toBe(proj.site_project);
      const rec = await asApp(async () => (await execDb.query(
        `SELECT public.pmo_milestone_ledger_reconcile() AS j`)).rows[0].j);
      expect(rec.ok).toBe(true);
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.pmo_milestone_ledger_links WHERE node_id = $1`, [node.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.pmo_milestone_post_ledger($1::uuid)`, [node.id]), /actor|job|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
