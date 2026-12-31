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
