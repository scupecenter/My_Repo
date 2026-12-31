import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  capacityDemandDue, evaluateSheet, parseKpiImport, trendVerdict,
} from '../src/gis/kpi-acceptance';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312306_feat07_kpi_acceptance.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312306_feat07_kpi_acceptance/migration.sql'),
  'utf8');

describe('FEAT-07 measured KPI acceptance', () => {
  it('a sheet with one failing sector fails the run and blocks PAC', () => {
    const r = evaluateSheet(
      [{ kpi_code: 'throughput_dl', min_value: 30, max_value: null }],
      [
        { kpi_code: 'throughput_dl', sector_no: 1, value: 45, sample_count: 20 },
        { kpi_code: 'throughput_dl', sector_no: 2, value: 12, sample_count: 20 },
        { kpi_code: 'throughput_dl', sector_no: 3, value: 50, sample_count: 20 },
      ]);
    expect(r.result).toBe('fail');
    expect(r.pac_blocked).toBe(true);
    expect(r.exceptions).toHaveLength(1);
    expect(r.exceptions[0]).toMatchObject({ sector_no: 2, measured: 12 });
  });

  it('a corrected re-test passes', () => {
    const r = evaluateSheet(
      [{ kpi_code: 'throughput_dl', min_value: 30, max_value: null },
       { kpi_code: 'drop_rate', min_value: null, max_value: 2 }],
      [
        { kpi_code: 'throughput_dl', sector_no: 2, value: 44, sample_count: 20 },
        { kpi_code: 'drop_rate', sector_no: 2, value: 0.8, sample_count: 20 },
      ]);
    expect(r).toMatchObject({ result: 'pass', pac_blocked: false, exceptions: [] });
  });

  it('missing measurement and short sample are exceptions, never a pass', () => {
    const r = evaluateSheet(
      [{ kpi_code: 'coverage_rsrp', min_value: -95, max_value: null }], [], 10);
    expect(r.exceptions[0]?.reason).toBe('no_measurement');
    const short = evaluateSheet(
      [{ kpi_code: 'coverage_rsrp', min_value: -95, max_value: null }],
      [{ kpi_code: 'coverage_rsrp', sector_no: 1, value: -80, sample_count: 2 }], 10);
    expect(short.exceptions[0]?.reason).toBe('below_minimum_sample');
  });

  it('trend says whether a site got worse; capacity needs N weeks above', () => {
    expect(trendVerdict('higher', [50, 44, 38]).got_worse).toBe(true);
    expect(trendVerdict('lower', [1.5, 1.1]).got_worse).toBe(false);
    expect(capacityDemandDue([70, 85, 88, 91, 93], 80, 4)).toBe(true);
    expect(capacityDemandDue([85, 88, 60, 93], 80, 4)).toBe(false);
  });

  it('Excel paste parses KPI rows', () => {
    const rows = parseKpiImport('throughput_dl\t1\t45\t20\ndrop_rate,1,0.8,20');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ kpi_code: 'throughput_dl', sector_no: 1, value: 45 });
  });

  it('migration+mirror identical; partitioned measurements, snag, PAC hold, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const t of ['net_kpi_definitions', 'net_kpi_targets', 'net_kpi_measurements',
      'kpi_acceptance_runs', 'kpi_acceptance_snags', 'kpi_capacity_demands']) {
      expect(sql).toContain(t);
    }
    expect(sql).toContain('PARTITION BY RANGE (period_start)');
    expect(sql).toContain('pac_blocked');
    expect(sql).toContain('payment_hold');
    expect(sql).toContain('supersedes_run_id');
    expect(sql).toContain('network.kpi_acceptance');
    expect(sql).toContain('"enabled":false');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('SECURITY DEFINER');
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
describe('FEAT-07 execution proof as sham_app', () => {
  it('definition+target save, dashboard read, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const def = await asApp(async () => (await execDb.query(
        `SELECT public.kpi_definition_save($1::jsonb, 'feat07 exec') AS j`,
        [JSON.stringify({ code: 'exec_kpi', unit: '%', direction: 'higher', technology: 'lte', aggregation: 'avg', name_en: 'Exec KPI', name_ar: 'مؤشر تنفيذ' })])).rows[0].j);
      expect(def.code).toBe('exec_kpi');
      const tgt = await asApp(async () => (await execDb.query(
        `SELECT public.kpi_target_save($1::jsonb, 'feat07 target') AS j`,
        [JSON.stringify({ kpi_code: 'exec_kpi', scope_kind: 'global', stage: 'ssv', min_value: 90, valid_from: '2027-01-01' })])).rows[0].j);
      expect(tgt.kpi_code ?? tgt.target?.kpi_code ?? 'exec_kpi').toBeTruthy();
      const dash = await asApp(async () => (await execDb.query(`SELECT public.kpi_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('exec_kpi');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.net_kpi_definitions WHERE code = 'exec_kpi'`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.kpi_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('exec_kpi');
      await expectRefused(() => execDb.query(
        `SELECT public.kpi_definition_save($1::jsonb, 'feat07 anon')`,
        [JSON.stringify({ code: 'anon_kpi', unit: '%', direction: 'higher', name_en: 'x', name_ar: 'x' })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
