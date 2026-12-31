import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aspectScore, canCloseDisposal, co2eKg, factorForPeriod,
  manifestOverdue, recycledPct, type EmissionFactor,
} from '../src/advanced-ops/environment';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312319_feat25_environment.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312319_feat25_environment/migration.sql'),
  'utf8');

const factors: EmissionFactor[] = [
  { sourceKind: 'diesel', factorKgCo2e: 2.68,
    validFrom: '2026-01-01', validTo: '2026-12-31' },
  { sourceKind: 'diesel', factorKgCo2e: 3.1,
    validFrom: '2027-01-01', validTo: null },
];

describe('FEAT-25 environment', () => {
  it('accept: changing a factor for next year does not change last year', () => {
    const lastYear = factorForPeriod(factors, 'diesel', '2026-01-01', '2026-12-31');
    const nextYear = factorForPeriod(factors, 'diesel', '2027-01-01', '2027-12-31');
    expect(co2eKg(1000, lastYear)).toBe(2680);
    expect(co2eKg(1000, nextYear)).toBe(3100);
    expect(sql).toContain('factor_kg_co2e');
    expect(sql).toContain('valid_from <= p_to');
  });

  it('accept: a disposal cannot close without its manifest', () => {
    expect(canCloseDisposal([])).toBe(false);
    expect(canCloseDisposal([{ manifestRef: null, receivedAt: '2026-12-01' }])).toBe(false);
    expect(canCloseDisposal(
      [{ manifestRef: 'M-1', receivedAt: '2026-12-01' }])).toBe(true);
    expect(sql).toContain('disposal_manifest_guard');
    expect(sql).toContain('cannot close without its waste manifest');
  });

  it('aspect score, recycled share and missing-manifest alert', () => {
    expect(aspectScore(4, 3)).toBe(12);
    expect(recycledPct([{ kg: 100, recycledKg: 40 }, { kg: 100, recycledKg: 60 }]))
      .toBe(50);
    expect(manifestOverdue(
      { state: 'shipped', manifestRef: null, shippedAt: '2026-12-01' },
      '2026-12-31')).toBe(true);
    expect(manifestOverdue(
      { state: 'shipped', manifestRef: 'M-1', shippedAt: '2026-12-01' },
      '2026-12-31')).toBe(false);
  });

  it('migration+mirror identical; aspects, waste, factors, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'environmental_aspects', 'waste_transfers', 'emission_factors',
      'emission_readings', 'emission_calculations', 'esg_calculate',
      'environment.esg', '"enabled":false', 'HSE_MANAGER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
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
describe('FEAT-25 execution proof as sham_app', () => {
  it('environmental aspect save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'environment.esg'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.environmental_aspect_save($1::jsonb, 'feat25 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-EA-1", "activity": "exec activity", "impact": "exec impact", "severity": 3, "likelihood": 2, "state": "active"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-EA-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.esg_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-EA-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.environmental_aspects WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.esg_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-EA-1');
      await expectRefused(() => execDb.query(
        `SELECT public.environmental_aspect_save($1::jsonb, 'feat25 anon')`,
        [JSON.stringify({"code": "EXEC-EA-1", "activity": "exec activity", "impact": "exec impact", "severity": 3, "likelihood": 2, "state": "active"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
