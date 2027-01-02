import { describe, expect, it } from 'vitest';
import { PMO14_BENEFITS_OPS, pmo14BenefitsDecide } from '../src/pmo14/pmo14-benefits.dispatch';

const cfg = { reconciliationTolerancePercent: 1, exceptionRateThresholdPercent: 10,
  controlTowerSlaHours: { critical: 4, high: 24, medium: 72, low: 168 },
  boardPackSections: ['portfolio', 'finance', 'risks', 'gates', 'benefits', 'decisions'],
  knownTables: ['benefits_realization', 'projects', 'portfolios'],
  forecastBandPercent: 10, splitThresholdAmount: 10000, splitWindowDays: 7 };

describe('pmo14 operations', () => {
  it('covers 14 items with typed fields, one operation each', () => {
    expect(PMO14_BENEFITS_OPS).toHaveLength(14);
    expect(new Set(PMO14_BENEFITS_OPS.map((o) => o.item)).size).toBe(14);
    for (const op of PMO14_BENEFITS_OPS) expect(op.fields.length).toBeGreaterThan(0);
  });
  it('one portfolio model: a project in two portfolios and a second site store are rejected', () => {
    expect(() => pmo14BenefitsDecide('portfolio-model',
      { portfolios: 'P1|owner|PRJ1\nP2|owner|PRJ1', consumers: 'dashboard', siteGrouping: 'grouping-only' }, cfg, [])).toThrow(/two portfolios/);
    expect(() => pmo14BenefitsDecide('portfolio-model',
      { portfolios: 'P1|owner|PRJ1', consumers: '', siteGrouping: 'own-store' }, cfg, [])).toThrow(/grouping only/);
    const ok = pmo14BenefitsDecide('portfolio-model',
      { portfolios: 'P1|owner|PRJ1,PRJ2', consumers: 'dashboard,reports', siteGrouping: 'grouping-only' }, cfg, []);
    expect(ok.decision).toBe('one-portfolio-model'); expect(ok.duplicateStore).toBe(false);
  });
  it('one benefits reviews: duplicate source and nonexistent checked table are rejected', () => {
    expect(() => pmo14BenefitsDecide('benefits-reviews',
      { source: 'pmo_benefit_reviews', reviews: 'B1|rev|2026-01-01|100|80', checkedTables: '' }, cfg, [])).toThrow(/removed duplicate/);
    expect(() => pmo14BenefitsDecide('benefits-reviews',
      { source: 'benefits_realization', reviews: 'B1|rev|2026-01-01|100|80', checkedTables: 'no_such_table' }, cfg, [])).toThrow(/does not exist/);
    const ok = pmo14BenefitsDecide('benefits-reviews',
      { source: 'benefits_realization', reviews: 'B1|rev|2026-01-01|100|80', checkedTables: 'benefits_realization' }, cfg, []);
    expect((ok.reviews as Array<{ realizationPercent: number }>)[0]!.realizationPercent).toBe(80);
  });
  it('reconciliation needs solid contract_ref and document route; variance vs stored tolerance', () => {
    expect(() => pmo14BenefitsDecide('reconciliation', { rows: 'finance|100|101||doc1' }, cfg, [])).toThrow(/contract_ref/);
    const r = pmo14BenefitsDecide('reconciliation',
      { rows: 'finance|100|105|CTR-1|doc1\nrisk|50|50|CTR-2|doc2\nbenefits|200|199|CTR-3|doc3' }, cfg, []);
    expect(r.decision).toBe('variance-flagged');
    expect((r.rows as Array<{ withinTolerance: boolean }>).map((x) => x.withinTolerance)).toEqual([false, true, true]);
  });
  it('dashboard exceptions persist by scope and rollup carries team/owner/go-live', () => {
    const r = pmo14BenefitsDecide('dashboard-exceptions',
      { rows: 'TeamA|owner1|2026-03-01|3|10\nTeamB|owner2|2026-04-01|0|10', persistedScope: 'project' }, cfg, []);
    expect(r.serverPersisted).toBe(true); expect(r.aboveThreshold).toEqual(['TeamA']);
    expect(() => pmo14BenefitsDecide('dashboard-exceptions',
      { rows: 'TeamA||2026-03-01|3|10', persistedScope: 'global' }, cfg, [])).toThrow(/owner and go-live/);
  });
  it('telecom dictionary completeness and cost per on-air', () => {
    const full = ['on-air|10|sites', 'grid_power|8|sites', 'optical_fiber|6|sites', 'cw|9|sites',
      'te|9|sites', 'hoto|7|sites', 'cost-per-on-air|0|money', 'contractor|3|count'].join('\n');
    const r = pmo14BenefitsDecide('telecom-metrics', { metrics: full, totalCost: 1000, onAirSites: 10 }, cfg, []);
    expect(r.decision).toBe('dictionary-complete'); expect(r.costPerOnAir).toBe(100);
    const partial = pmo14BenefitsDecide('telecom-metrics', { metrics: 'on-air|10|sites', totalCost: 1000, onAirSites: 10 }, cfg, []);
    expect(partial.decision).toBe('dictionary-incomplete');
    expect(partial.missing).toContain('grid_power');
  });
  it('control tower SLA, acknowledgement and escalation', () => {
    const r = pmo14BenefitsDecide('control-tower',
      { exceptions: 'E1|owner|critical|10|lead\nE2|owner|low|1|' }, cfg, []);
    expect(r.decision).toBe('escalation-required');
    expect(r.escalations).toEqual(['E1', 'E2']);
  });
  it('board pack only from Report Center; gate pass without evidence blocked', () => {
    expect(() => pmo14BenefitsDecide('board-pack',
      { period: '2026-Q1', source: 'manual-copy', sections: 'portfolio' }, cfg, [])).toThrow(/Report Center/);
    const pack = pmo14BenefitsDecide('board-pack',
      { period: '2026-Q1', source: 'report-center', sections: 'portfolio,finance,risks,gates,benefits,decisions' }, cfg, []);
    expect(pack.decision).toBe('pack-generated'); expect(pack.frozen).toBe(true);
    const gates = pmo14BenefitsDecide('gate-assurance', { gates: 'G1|owner||pass\nG2|owner|ev1,ev2|pass' }, cfg, []);
    expect(gates.decision).toBe('pass-blocked');
  });
  it('goals alignment score links investment/funding/benefits; lessons merge and link', () => {
    const goals = pmo14BenefitsDecide('goals-alignment',
      { goals: 'GoalA|INV1|FND1|100|80|3\nGoalB|INV2|FND2|100|100|1' }, cfg, []);
    expect(goals.alignmentScore).toBe(85);
    expect(() => pmo14BenefitsDecide('goals-alignment', { goals: 'GoalA||FND1|100|80|1' }, cfg, [])).toThrow(/investment and funding/);
    const lessons = pmo14BenefitsDecide('lessons-learned',
      { lessons: 'Survey before design|PRJ1|design|add survey step|pm\nsurvey  before design|PRJ2|design|add survey step|pm2',
        newProjects: 'PRJ9' }, cfg, []);
    expect(lessons.duplicatesMerged).toBe(1); expect(lessons.linkedNewProjects).toEqual(['PRJ9']);
  });
  it('AI finance/contractor numbers are cited ranges; anomaly is a signal only', () => {
    expect(() => pmo14BenefitsDecide('ai-finance', { rows: 'capex|100|120|' }, cfg, [])).toThrow(/citation/);
    const fin = pmo14BenefitsDecide('ai-finance', { rows: 'capex|100|120|ledger-7' }, cfg, []);
    expect((fin.rows as Array<{ forecastRange: number[] }>)[0]!.forecastRange).toEqual([108, 132]);
    const con = pmo14BenefitsDecide('ai-contractor', { rows: 'ACME|90|80|1|qc-report-3' }, cfg, []);
    expect(con.aggregationOnly).toBe(true);
    const anom = pmo14BenefitsDecide('ai-anomaly',
      { payments: 'VendorX|6000|2026-01-01|ap1\nVendorX|6000|2026-01-03|ap1\nVendorY|500|2026-01-01|ap2' }, cfg, []);
    expect(anom.decision).toBe('review-signals-raised'); expect(anom.autoAction).toBe(false);
    expect((anom.signals as Array<{ kind: string }>)[0]!.kind).toBe('possible-split');
  });
  it('separation of duties: proposer cannot approve; financial edit needs strengthened approval', () => {
    expect(() => pmo14BenefitsDecide('ai-sod',
      { proposer: 'a', approver: 'a', mode: 'draft', strengthenedApproval: '' }, cfg, [])).toThrow(/separation of duties/);
    const blocked = pmo14BenefitsDecide('ai-sod',
      { proposer: 'a', approver: 'b', mode: 'financial-edit', strengthenedApproval: '' }, cfg, ['approvals.approve']);
    expect(blocked.decision).toBe('financial-edit-blocked'); expect(blocked.applied).toBe(false);
    const draft = pmo14BenefitsDecide('ai-sod',
      { proposer: 'a', approver: 'b', mode: 'draft', strengthenedApproval: '' }, cfg, []);
    expect(draft.decision).toBe('ai-draft-allowed'); expect(draft.defaultMode).toBe('read/draft');
  });
});
