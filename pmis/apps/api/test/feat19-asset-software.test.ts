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
