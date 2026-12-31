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
