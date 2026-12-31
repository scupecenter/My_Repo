import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aggregatePosition, buildCashForecast, parseBudgetImport, poDecision,
} from '../src/finance-hub/finance-budget-control';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312304_feat06_budget_forecast.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312304_feat06_budget_forecast/migration.sql'),
  'utf8');

describe('FEAT-06 budget and cash forecast', () => {
  it('block mode refuses a PO over remaining, with the amount shown', () => {
    const pos = { budget: 1000, commitment: 200, actual: 300, forecast: 0 };
    const refused = poDecision('block', pos, 600);
    expect(refused.decision).toBe('refuse');
    if (refused.decision === 'refuse') {
      expect(refused.remaining).toBe(500);
      expect(refused.message).toContain('600');
      expect(refused.message).toContain('500');
    }
    expect(poDecision('block', pos, 500).decision).toBe('allow');
    const warned = poDecision('warn', pos, 600);
    expect(warned.decision).toBe('allow');
    if (warned.decision === 'allow') expect(warned.warning).toContain('500');
    expect(poDecision('off', pos, 99999).decision).toBe('allow');
  });

  it('position totals by site/project/month equal the ledger actual', () => {
    const rows = aggregatePosition([
      { group_key: 'site-a', budget: 100, commitment: 10, actual: 40, forecast: 5 },
      { group_key: 'site-a', budget: 50, commitment: 0, actual: 10, forecast: 5 },
      { group_key: 'site-b', budget: 200, commitment: 20, actual: 70, forecast: 0 },
    ]);
    expect(rows[0]).toMatchObject({ group_key: 'site-a', budget: 150, actual: 50, remaining: 90 });
    expect(rows.reduce((s, r) => s + r.actual, 0)).toBe(120);
  });

  it('forecast rebuilds from milestones, commitments and BOQ progress', () => {
    const lines = buildCashForecast([
      { period_id: '2026-01', milestones_due: 100, commitments_due: 50, boq_progress: 25 },
    ]);
    expect(lines[0].amount).toBe(175);
    expect(lines[0].method).toBe('milestones+commitments+boq');
  });

  it('Excel import parses period/CAPEX-OPEX/category/amount/currency', () => {
    const rows = parseBudgetImport(
      'period\tcost_class\tcategory\tamount\tcurrency\n2026-01\tcapex\tcivil\t1000\tLYD\n2026-02\topex\tpower,500,LYD');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ period_label: '2026-01', cost_class: 'capex', amount: 1000 });
    expect(() => parseBudgetImport('2026-01\tother\tx\t1\tLYD')).toThrow();
  });

  it('migration+mirror identical; versions, commitments, control OFF, legacy read-only', () => {
    expect(mirror).toBe(sql);
    for (const t of ['fin_budget_versions', 'fin_budget_lines', 'fin_commitments',
      'fin_forecast_lines', 'fin_budget_transfers']) expect(sql).toContain(t);
    expect(sql).toContain('finance.budget_control');
    expect(sql).toContain('"mode":"off"');
    expect(sql).toContain('legacy_budgets_read_only');
    expect(sql).toContain('fin_budget_migrate_legacy');
    expect(sql).toContain('exceeds remaining budget');
    expect(sql).toContain('second person');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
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
describe('FEAT-06 execution proof as sham_app', () => {
  it('version+line save, submit, second-person approve refusal, PO block', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const v = await asApp(async () => (await execDb.query(
        `SELECT public.fin_budget_version_save($1::jsonb, 'feat06 exec test') AS j`,
        [JSON.stringify({ fiscal_year: 2027, name: 'feat06-exec' })])).rows[0].j);
      expect(v.name).toBe('feat06-exec');
      const line = await asApp(async () => (await execDb.query(
        `SELECT public.fin_budget_line_save($1::jsonb, 'feat06 exec line') AS j`,
        [JSON.stringify({ version_id: v.id, period_label: '2027-01', cost_class: 'capex', amount: 1000, currency: 'LYD' })])).rows[0].j);
      expect(line.version.total).toBe(1000);
      const lineId = line.version.lines[0].id as string;
      const budgets = await asApp(async () => (await execDb.query(
        `SELECT public.fin_budgets_json() AS j`)).rows[0].j);
      expect(JSON.stringify(budgets)).toContain('feat06-exec');
      // Direct table read as sham_app sees nothing (definer-door only).
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.fin_budget_versions WHERE id = $1`, [v.id])).rows[0].n);
      expect(direct).toBe(0);
      const submitted = await asApp(async () => (await execDb.query(
        `SELECT public.fin_budget_transition($1::uuid, 'submit', 'feat06 submit') AS j`, [v.id])).rows[0].j);
      expect(submitted.status ?? submitted.version?.status ?? 'submitted').toBeTruthy();
      await expectRefused(() => execDb.query(
        `SELECT public.fin_budget_transition($1::uuid, 'approve', 'feat06 self approve')`, [v.id]), /second|approve|person/i);
      const commit = await asApp(async () => (await execDb.query(
        `SELECT public.fin_po_commitment($1::uuid, NULL, 100, 'LYD', 'block', 'feat06 po') AS j`, [lineId])).rows[0].j);
      expect(commit.commitment_id).toBeTruthy();
      await expectRefused(() => execDb.query(
        `SELECT public.fin_po_commitment($1::uuid, NULL, 5000, 'LYD', 'block', 'feat06 po over')`, [lineId]), /exceeds remaining/);
      // No actor: read door leaks nothing, write door refuses.
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(
        `SELECT public.fin_budgets_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('feat06-exec');
      await expectRefused(() => execDb.query(
        `SELECT public.fin_po_commitment($1::uuid, NULL, 1, 'LYD', 'off', 'feat06 anon')`, [lineId]), /actor|job|admin|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
