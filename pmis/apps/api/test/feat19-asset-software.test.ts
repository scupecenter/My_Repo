import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  configChangeAlert, isApprovedVersion, plannedJobsPerSite, softwareKpi, supportRadar,
} from '../src/assets/asset-software';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312314_feat19_asset_software.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312314_feat19_asset_software/migration.sql'),
  'utf8');

describe('FEAT-19 software versions and configuration backup', () => {
  it('support end radar 365/180/90 days and out of support', () => {
    expect(supportRadar('2027-03-31', '2026-12-31')).toBe(90);
    expect(supportRadar('2027-06-29', '2026-12-31')).toBe(180);
    expect(supportRadar('2027-12-31', '2026-12-31')).toBe(365);
    expect(supportRadar('2026-12-01', '2026-12-31')).toBe(0);
    expect(supportRadar(null, '2026-12-31')).toBeNull();
  });

  it('accept: marking unsupported lists assets and opens one planned job per site', () => {
    const jobs = plannedJobsPerSite([
      { assetId: 'a1', siteId: 's1' }, { assetId: 'a2', siteId: 's1' },
      { assetId: 'a3', siteId: 's2' },
    ]);
    expect(jobs).toEqual([
      { siteId: 's1', assetIds: ['a1', 'a2'] },
      { siteId: 's2', assetIds: ['a3'] },
    ]);
  });

  it('unapproved version and config change outside approved change alert', () => {
    expect(isApprovedVersion('supported', ['7.1'], '7.0')).toBe(false);
    expect(isApprovedVersion('approved', [], '7.0')).toBe(true);
    expect(configChangeAlert({
      previousHash: 'aaa', newHash: 'bbb', approvedNetworkChangeRef: null,
    })).toBe(true);
    expect(configChangeAlert({
      previousHash: 'aaa', newHash: 'bbb', approvedNetworkChangeRef: 'CHG-1',
    })).toBe(false);
    expect(softwareKpi([
      { approved: true, outOfSupport: false }, { approved: false, outOfSupport: true },
    ])).toEqual({ approvedPct: 50, outOfSupport: 1 });
  });

  it('migration+mirror identical; catalogue, configs, contract assets, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'software_catalogue', 'asset_software', 'asset_config_files',
      'support_contract_assets', 'asset_software_jobs', 'support_end',
      'assets.software', '"enabled":false', 'IP_ENG', 'TE_ENG',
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
describe('FEAT-19 execution proof as sham_app', () => {
  it('software catalogue save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'assets.software'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.software_catalogue_save($1::jsonb, 'feat19 exec test') AS j`,
        [JSON.stringify({"vendor": "exec-vendor", "model": "exec-model", "version": "1.0", "status": "supported"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('exec-vendor');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.asset_software_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('exec-vendor');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.software_catalogue WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.asset_software_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('exec-vendor');
      await expectRefused(() => execDb.query(
        `SELECT public.software_catalogue_save($1::jsonb, 'feat19 anon')`,
        [JSON.stringify({"vendor": "exec-vendor", "model": "exec-model", "version": "1.0", "status": "supported"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
