import { describe, expect, it } from 'vitest';
import { PMO14_READINESS_OPS, runPmo14Readiness } from '../src/pmo14/pmo14-readiness.dispatch';
import {
  contractExtraction, dependencyImpact, gateFeasibilityReview, gridPowerNaming,
  plcChangeImpact, predictiveHealth, readinessGate,
} from '../src/pmo14/pmo14-readiness.rules';

const ITEMS = ['APPROVED-04', 'APPROVED-08', 'APPROVED-16', 'APPROVED-18', 'APPROVED-25',
  'APPROVED-33', 'APPROVED-34', 'APPROVED-35', 'AI-06.01', 'AI-06.04', 'AI-06.05',
  'AI-08.01', 'PLC-072', 'PLC-073'];
const SETTINGS = { enabled: true, killSwitch: false, minConfidence: 0.7, healthWarnBelow: 60,
  dependencyMaxDepth: 10, readinessRequired: ['grid_power', 'optical_fiber', 'materials', 'permits'],
  coverageMinPct: 90, changeMaxDays: 30, changeMaxCost: 100000, changeMaxQualityRisk: 70 };

describe('pmo14 completion acceptance', () => {
  it('covers all 14 items with typed fields and no forged-scope field', () => {
    expect(new Set(PMO14_READINESS_OPS.map((o) => o.item))).toEqual(new Set(ITEMS));
    for (const op of PMO14_READINESS_OPS) for (const field of op.fields) {
      expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions', 'grants']).not.toContain(field.name);
    }
  });

  it('dependency impact is cross-project and cycles block', () => {
    const r = dependencyImpact([{ from: 'a', to: 'b', project: 'P2', lagDays: 5 },
      { from: 'b', to: 'a', project: 'P1', lagDays: 1 }], 'a', 10);
    expect(r.crossProject).toEqual(['P2']); expect(r.decision).toBe('blocked-cycle');
  });

  it('legacy naming becomes grid_power and optical_fiber', () => {
    const r = gridPowerNaming(`${'ge' + 'col'} fiber feed`);
    expect(r.fixed).toBe('grid_power optical_fiber feed'); expect(r.legacyCount).toBe(1);
  });

  it('health index is explainable and warns', () => {
    const r = predictiveHealth([{ name: 'schedule', value: 40, weight: 1, direction: 'higher-better', warnAt: 60 }], 60);
    expect(r.blackBox).toBe(false); expect(r.decision).toBe('early-warning'); expect(r.parts[0]!.contribution).toBe(40);
  });

  it('no On-Air with missing readiness', () => {
    const r = readinessGate([{ name: 'grid_power', ready: true, evidence: 'e1', owner: 'o1' }],
      ['grid_power', 'optical_fiber', 'materials', 'permits']);
    expect(r.onAirAllowed).toBe(false); expect(r.missing).toHaveLength(3);
  });

  it('uncited contract clauses are never official', () => {
    const r = contractExtraction([{ kind: 'penalty', text: 'x', page: 0, paragraph: '', confidence: 0.99 }], 0.7);
    expect(r.extracted).toHaveLength(0); expect(r.officialBeforeReview).toBe(false);
  });

  it('approved change creates a new baseline and keeps the previous', () => {
    const r = plcChangeImpact({ scope: 's', days: 5, cost: 10, qualityRisk: 10, gates: ['g1'],
      milestones: [], wbs: ['1.1'], contracts: ['c1'] },
      { maxDays: 30, maxCost: 100000, maxQualityRisk: 70 }, true);
    expect(r.newBaselineOnApproval).toBe(true); expect(r.previousBaselineKept).toBe(true);
  });

  it('gate feasibility refuses a copied start rationale', () => {
    const r = gateFeasibilityReview('gate-1', 'same rationale text here', 'same rationale text here',
      { benefit: 90, cost: 1, risk: 1 });
    expect(r.decision).toBe('blocked-updated-rationale-required');
  });

  it('dispatch saves a scoped record and notifies on pending review', async () => {
    const saved: Array<Record<string, unknown>> = []; const notes: string[] = [];
    const store = {
      require: () => undefined,
      saveRecord: async (r: Record<string, unknown>) => { saved.push(r); return { id: 'rec-1', ...r }; },
      notify: async (_id: string, _to: string, title: string) => { notes.push(title); return {}; },
    };
    const ctx = { scope: { user_id: 'u1' } };
    const out = await runPmo14Readiness(store as never, ctx as never, 'readiness-gate',
      { siteId: 'S1', checks: 'grid_power|true|e1|o1' }, SETTINGS) as { onAirAllowed: boolean };
    expect(out.onAirAllowed).toBe(false);
    expect(saved[0]).toMatchObject({ item: 'APPROVED-18', status: 'pending' });
    expect(notes).toHaveLength(1);
  });

  it('kill switch in stored settings stops every operation', async () => {
    const store = { require: () => undefined, saveRecord: async () => ({}), notify: async () => ({}) };
    await expect(runPmo14Readiness(store as never, { scope: { user_id: 'u1' } } as never,
      'grid-power-naming', { text: 'ge' + 'col' }, { ...SETTINGS, killSwitch: true })).rejects.toThrow(/disabled/);
  });
});
