import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newPrVerdict, planCarriers, type PrState } from '../src/settings/pr-carrier-plan';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312503_mrg01_pr_carrier_plan.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312503_mrg01_pr_carrier_plan/migration.sql'), 'utf8');

const pr = (over: Partial<PrState>): PrState => ({
  number: 1, title: 'feat', branch: 'feat/x', on_main_pct: 0, unique_lines: 100,
  merges_clean: false, stacked_on: null, has_migration: false, deletes_main: false,
  preservation_copy: false, dependency_update: false, docs_only: false, ...over,
});

describe('MRG-01 PR carrier plan', () => {
  it('classifies every measured state and picks one carrier per feature', () => {
    const plan = planCarriers([
      pr({ number: 10, title: 'OM-01 tickets', branch: 'feat/om-tickets', merges_clean: true }),
      pr({ number: 11, title: 'OM-01 tickets again', branch: 'feat/om-tickets-2' }),
      pr({ number: 12, title: 'already merged', on_main_pct: 100, unique_lines: 0 }),
      pr({ number: 13, title: 'preservation', preservation_copy: true }),
      pr({ number: 14, title: 'half on main', on_main_pct: 60, unique_lines: 40 }),
      pr({ number: 15, title: 'deps', dependency_update: true }),
      pr({ number: 16, title: 'docs', docs_only: true }),
      pr({ number: 17, title: 'deletes main', deletes_main: true }),
    ]);
    expect(plan.counts.carrier).toBe(1);
    expect(plan.counts.port_to_carrier_then_close).toBe(1);
    expect(plan.counts.close_owner_approved).toBe(2);
    expect(plan.owner_approval_required).toEqual([12, 13]);
    expect(plan.carriers[0]).toMatchObject({ area: 'om', feature: 'OM-01', carrier: 10 });
    expect(plan.duplicate_features).toEqual([]);
    expect(plan.under_fifty).toBe(true);
  });

  it('accept shape: 2490 measured PRs project under 50 with the definition mix', () => {
    const rows: PrState[] = [];
    let n = 0;
    const add = (count: number, over: Partial<PrState>) => {
      for (let i = 0; i < count; i++) rows.push(pr({ number: ++n, ...over }));
    };
    add(47, { on_main_pct: 100, unique_lines: 0 });
    add(41, { preservation_copy: true });
    add(332, { on_main_pct: 60, unique_lines: 40 });
    add(19, { dependency_update: true });
    add(172, { docs_only: true });
    for (let i = 0; i < 1818; i++) {
      rows.push(pr({ number: ++n, title: `FEAT-${(i % 30) + 1} work`, branch: `feat/feat-${(i % 30) + 1}-${i}` }));
    }
    add(61, { deletes_main: true });
    const plan = planCarriers(rows);
    expect(plan.total).toBe(2490);
    expect(plan.carriers.length).toBeLessThanOrEqual(30);
    expect(newPrVerdict(plan, { area: plan.carriers[0]!.area, feature: plan.carriers[0]!.feature }).ok).toBe(true);
    expect(newPrVerdict(plan, { area: 'om', feature: 'NOPE-99' }).ok).toBe(false);
  });

  it('migration+mirror identical; owner gate, settings OFF, RLS definer', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'pr_carrier_plan_runs', 'owner_approved', 'content_checked',
      'repo.pr_carrier_plan', '"enabled":false', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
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
describe('MRG-01 execution proof as sham_app', () => {
  it('pr carrier plan save/dashboard, close without approval refused, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'repo.pr_carrier_plan'`);
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.pr_carrier_plan_save($1::jsonb, 'mrg01 exec test') AS j`,
        [JSON.stringify({ total: 3, projected_open: 2, under_fifty: true, counts: { exec: 3 },
          planned: [{ pr_number: 999001, action: 'keep', area: 'exec', feature: 'exec-feature' }] })])).rows[0].j);
      expect(saved).toBeTruthy();
      const dash = await asApp(async () => (await execDb.query(
        `SELECT public.pr_carrier_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('999001');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.pr_carrier_plan_items WHERE pr_number = 999001`)).rows[0].n);
      expect(direct).toBe(0);
      await expectRefused(() => execDb.query(
        `SELECT public.pr_carrier_plan_save($1::jsonb, 'mrg01 close')`,
        [JSON.stringify({ total: 1, projected_open: 0, planned: [{ pr_number: 999002, action: 'close_owner_approved' }] })]),
        /validation/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.pr_carrier_plan_save($1::jsonb, 'mrg01 anon')`,
        [JSON.stringify({ total: 1, projected_open: 1, planned: [] })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
