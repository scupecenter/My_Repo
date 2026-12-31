import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { healthKpi, healthScore, simulateBudget } from '../src/assets/asset-health';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312311_feat16_asset_health_renewal.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312311_feat16_asset_health_renewal/migration.sql'),
  'utf8');

describe('FEAT-16 asset health, risk and renewal plan', () => {
  it('scores from age, condition, failures, meter, battery and support end', () => {
    const good = healthScore({
      condition: 'good', criticality: 'low', ageMonths: 12, usefulLifeMonths: 120,
      replacementOverdue: false, supportEnded: false, failureCount: 0,
      meterRatio: 0.1, batteryTestPct: 95, replacementCost: 10000,
    });
    const bad = healthScore({
      condition: 'failed', criticality: 'critical', ageMonths: 180, usefulLifeMonths: 120,
      replacementOverdue: true, supportEnded: true, failureCount: 6,
      meterRatio: 1, batteryTestPct: 20, replacementCost: 10000,
    });
    expect(good.score).toBeGreaterThan(85);
    expect(bad.score).toBeLessThan(25);
    expect(bad.failureProbability).toBeGreaterThan(good.failureProbability);
    expect(bad.riskValue).toBeGreaterThan(good.riskValue);
    expect(Object.keys(bad.factors)).toContain('battery');
  });

  it('accept: a lower budget moves items later and shows the higher risk', () => {
    const lines = [
      { id: 'a', assetId: 'a1', year: 2027, cost: 900, riskBefore: 500, riskAfter: 50 },
      { id: 'b', assetId: 'b1', year: 2027, cost: 900, riskBefore: 300, riskAfter: 30 },
      { id: 'c', assetId: 'c1', year: 2027, cost: 900, riskBefore: 100, riskAfter: 10 },
    ];
    const full = simulateBudget(lines, 2027, 2028, 1000);
    const low = simulateBudget(lines, 2027, 2028, 500);
    expect(full.lines.find((l) => l.id === 'b')?.year).toBe(2028);
    expect(low.deferred).toBe(3);
    expect(low.riskAfter).toBeGreaterThan(full.riskAfter);
    expect(low.riskAfter).toBe(low.riskBefore);
  });

  it('KPI: poor health %, risk value and renewal backlog', () => {
    expect(healthKpi([{ score: 20, riskValue: 100 }, { score: 90, riskValue: 5 }]))
      .toEqual({ poorPct: 50, riskValue: 105, backlog: 1 });
  });

  it('migration+mirror identical; models, scores, costs, plans, demand, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'asset_health_models', 'asset_health_scores', 'asset_replacement_costs',
      'renewal_plans', 'renewal_plan_lines', 'score_profiles', 'score_factors',
      'score_history', 'renewal_plan_simulate', 'renewal_plan_approve',
      'pmo_demands', 'demand_id', 'assets.health', '"enabled":false',
      'PMO_ANALYST', 'COST_CONTROLLER', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});
