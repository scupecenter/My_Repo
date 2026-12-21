/** PLC finance tolerance rules (carrier #3914). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  assessPlcBusinessCaseFinance,
  assessPlcCommitment,
  assessPlcToleranceFromSettings,
  assessPlcEvmAgainstTolerance,
  assertPlcEscalationDecision,
  assertPlcFinanceWriteAllowed,
  buildPlcReversingEntry,
  detectPlcRequestSplitting,
  plcToleranceLooseningRefusal,
  recordPlcBaselineVariance,
  resolvePlcTolerance,
  type PlcFinancialEntry,
  type PlcToleranceCap,
  type PlcToleranceRequest,
} from '../src/pmo-baseline/plc-finance';

const costCaps: PlcToleranceCap[] = [
  { level: 'organisation', dimension: 'cost', source: 'org policy', relativePct: 10, unit: 'LYD', locked: true },
  { level: 'project', dimension: 'cost', source: 'project charter', absolute: 50000, unit: 'LYD' },
  { level: 'stage', dimension: 'cost', source: 'stage plan', absolute: 20000, relativePct: 5, unit: 'LYD' },
];

describe('plc finance: tolerance resolution (PLC-069)', () => {
  it('narrowest cap wins; absolute and relative, whichever bites first', () => {
    // Baseline 1,000,000: org 10% = 100,000; project 50,000; stage min(20,000, 5% = 50,000).
    const resolved = resolvePlcTolerance('cost', costCaps, 1000000);
    expect(resolved.cap).toBe(20000);
    expect(resolved.bindingLevel).toBe('stage');
    expect(resolved.bindingForm).toBe('absolute');
    // Smaller baseline makes the relative form bite first at org level.
    const small = resolvePlcTolerance(
      'cost',
      [{ level: 'organisation', dimension: 'cost', source: 'org policy', absolute: 90000, relativePct: 10, unit: 'LYD' }],
      500000,
    );
    expect(small.cap).toBe(50000);
    expect(small.bindingForm).toBe('relative');
  });

  it('a locked higher cap is never loosened by a lower level, refusal names the source', () => {
    const refusal = plcToleranceLooseningRefusal(
      costCaps,
      { level: 'wbs_package', dimension: 'cost', source: 'package plan', absolute: 150000, unit: 'LYD' },
      1000000,
    );
    expect(refusal).toContain('org policy');
    expect(refusal).toContain('refused');
    // Tightening below the locked cap is allowed.
    expect(
      plcToleranceLooseningRefusal(
        costCaps,
        { level: 'wbs_package', dimension: 'cost', source: 'package plan', absolute: 10000, unit: 'LYD' },
        1000000,
      ),
    ).toBeNull();
  });

  it('relative cap without a baseline, mixed units and missing caps refuse, never zero', () => {
    expect(() => resolvePlcTolerance('cost', costCaps, null)).toThrow(/never read as zero/);
    expect(() =>
      resolvePlcTolerance(
        'cost',
        [...costCaps, { level: 'project', dimension: 'cost', source: 'usd cap', absolute: 1, unit: 'USD' }],
        1000000,
      ),
    ).toThrow(/unit mismatch/);
    expect(() => resolvePlcTolerance('risk', costCaps, 1000000)).toThrow(/safe default is closed/);
  });
});

describe('plc finance: commitment verdicts (PLC-070, PLC-T39)', () => {
  const tolerance = resolvePlcTolerance('cost', costCaps, 1000000); // cap 20,000 LYD

  it('inside tolerance the project manager manages and reports', () => {
    const a = assessPlcCommitment({ tolerance, forecastDeviation: 15000, actualDeviation: 5000, escalateTo: 'portfolio board' });
    expect(a.verdict).toBe('within_tolerance_pm_manages_and_reports');
    expect(a.mayCommit).toBe(true);
    expect(a.escalateTo).toBeNull();
  });

  it('a forecast breach escalates before commitment (PLC-T39)', () => {
    const a = assessPlcCommitment({ tolerance, forecastDeviation: 25000, actualDeviation: 5000, escalateTo: 'portfolio board' });
    expect(a.verdict).toBe('forecast_breach_escalate_before_commitment');
    expect(a.mayCommit).toBe(false);
    expect(a.escalateTo).toBe('portfolio board');
  });

  it('an actual breach stops anything increasing it until a decision', () => {
    const a = assessPlcCommitment({ tolerance, forecastDeviation: 10000, actualDeviation: 30000, escalateTo: 'portfolio board' });
    expect(a.verdict).toBe('actual_breach_stop_increasing_until_decision');
    expect(a.mayCommit).toBe(false);
  });

  it('silence, timeout and self-approval never release an escalation', () => {
    const a = assessPlcCommitment({ tolerance, forecastDeviation: 25000, actualDeviation: 0, escalateTo: 'portfolio board' });
    for (const decision of ['pending', 'timed_out', 'rejected', null] as const) {
      expect(() =>
        assertPlcEscalationDecision({ assessment: a, decision, requesterId: 'pm-1', deciderId: 'board-1' }),
      ).toThrow(/never approval/);
    }
    expect(() =>
      assertPlcEscalationDecision({ assessment: a, decision: 'approved', requesterId: 'pm-1', deciderId: 'pm-1' }),
    ).toThrow(/never approves their own/);
    expect(() =>
      assertPlcEscalationDecision({ assessment: a, decision: 'approved', requesterId: 'pm-1', deciderId: 'board-1' }),
    ).not.toThrow();
  });
});

describe('plc finance: anti-splitting and baseline variance (PLC-071, PLC-T40)', () => {
  const tolerance = resolvePlcTolerance('cost', costCaps, 1000000); // cap 20,000 LYD
  const req = (id: string, amount: number, requestedAt: string, stageCode = 'execution_integration'): PlcToleranceRequest => ({
    id,
    projectId: 'project-1',
    stageCode,
    wbsPackageId: 'package-1',
    dimension: 'cost',
    amount,
    requesterId: 'pm-1',
    purpose: 'site works',
    requestedAt,
  });

  it('slicing under the cap is detected cumulatively (PLC-T40)', () => {
    const finding = detectPlcRequestSplitting({
      tolerance,
      requests: [
        req('r1', 9000, '2026-12-10T09:00:00Z'),
        req('r2', 9000, '2026-12-11T09:00:00Z'),
        req('r3', 9000, '2026-12-12T09:00:00Z'),
      ],
      windowDays: 30,
      now: '2026-12-14T09:00:00Z',
    });
    expect(finding.splittingDetected).toBe(true);
    expect(finding.cumulativeAmount).toBe(27000);
    expect(finding.eachWithinCapAlone).toBe(true);
    expect(finding.countedRequestIds).toEqual(['r1', 'r2', 'r3']);
  });

  it('requests outside the window or another stage are not counted together', () => {
    const finding = detectPlcRequestSplitting({
      tolerance,
      requests: [
        req('r1', 9000, '2026-12-12T09:00:00Z'),
        req('r2', 9000, '2026-10-01T09:00:00Z'),
        req('r3', 9000, '2026-12-13T09:00:00Z', 'design_readiness'),
      ],
      windowDays: 30,
      now: '2026-12-14T09:00:00Z',
    });
    expect(finding.splittingDetected).toBe(false);
    expect(finding.countedRequestIds).toEqual(['r1']);
  });

  it('a variance opens a decision and never rewrites the baseline', () => {
    const v = recordPlcBaselineVariance({
      baselineVersion: 3,
      dimension: 'cost',
      planned: 100000,
      forecast: 125000,
      actual: 110000,
      cause: 'material price rise',
      impact: 'stage gate tolerance breached',
      correction: 're-tender remaining works',
    });
    expect(v.opensDecision).toBe(true);
    expect(v.rewritesBaseline).toBe(false);
    expect(() =>
      recordPlcBaselineVariance({
        baselineVersion: 3, dimension: 'cost', planned: 1, forecast: 2, actual: 3,
        cause: '', impact: 'x', correction: 'y',
      }),
    ).toThrow(/stated cause/);
  });
});

describe('plc finance: reversing entry, never delete (PLC-T47, PLC-090)', () => {
  const original: PlcFinancialEntry = {
    id: 'entry-1',
    projectId: 'project-1',
    stageCode: 'execution_integration',
    wbsPackageId: 'package-1',
    amount: 45000,
    currency: 'LYD',
    kind: 'original',
  };

  it('builds a negated reversal referencing the original, idempotently', () => {
    const reversal = buildPlcReversingEntry({ original, reversalId: 'entry-2', reason: 'wrong package', actorId: 'fin-1' });
    expect(reversal.amount).toBe(-45000);
    expect(reversal.reversesEntryId).toBe('entry-1');
    expect(reversal.currency).toBe('LYD');
    expect(reversal.idempotencyKey).toBe('plc-finance:reversal:entry-1');
    // The original record itself is untouched: correction is a new entry.
    expect(original.amount).toBe(45000);
    expect(original.kind).toBe('original');
  });

  it('double reversal and reversing a reversal refuse', () => {
    expect(() =>
      buildPlcReversingEntry({
        original: { ...original, reversedByEntryId: 'entry-2' },
        reversalId: 'entry-3', reason: 'again', actorId: 'fin-1',
      }),
    ).toThrow(/already reversed/);
    const reversal = buildPlcReversingEntry({ original, reversalId: 'entry-2', reason: 'wrong package', actorId: 'fin-1' });
    expect(() =>
      buildPlcReversingEntry({ original: reversal, reversalId: 'entry-3', reason: 'undo', actorId: 'fin-1' }),
    ).toThrow(/never reversed/);
  });
});

describe('plc finance: earned value against tolerance', () => {
  const tolerance = resolvePlcTolerance('cost', costCaps, 1000000); // cap 20,000 LYD

  it('forecast overrun beyond tolerance escalates before commitment', () => {
    const result = assessPlcEvmAgainstTolerance({
      evm: { bac: 1000000, pv: 500000, ev: 400000, ac: 500000 },
      unavailableReasons: [],
      costTolerance: tolerance,
      varianceThresholdPct: 10,
      escalateTo: 'portfolio board',
    });
    expect(result.evmAvailable).toBe(true);
    expect(result.varianceBreach).toBe(true);
    expect(result.forecastCostDeviation).toBeGreaterThan(20000);
    expect(result.assessment?.verdict).toBe('actual_breach_stop_increasing_until_decision');
    expect(result.assessment?.mayCommit).toBe(false);
  });

  it('unavailable earned value declares no verdict and is never zero', () => {
    const result = assessPlcEvmAgainstTolerance({
      evm: { bac: 1000000, pv: 0, ev: 0, ac: 0 },
      unavailableReasons: ['no_approved_baseline', 'no_cost_match'],
      costTolerance: tolerance,
      varianceThresholdPct: 10,
      escalateTo: 'portfolio board',
    });
    expect(result.evmAvailable).toBe(false);
    expect(result.unavailableReasons).toEqual(['no_approved_baseline', 'no_cost_match']);
    expect(result.forecastCostDeviation).toBeNull();
    expect(result.assessment).toBeNull();
  });
});

describe('plc finance: AI and external guard', () => {
  it('AI proposes a draft only; no external write in the first release', () => {
    expect(() => assertPlcFinanceWriteAllowed({ actorKind: 'ai', action: 'propose_draft' })).not.toThrow();
    expect(() => assertPlcFinanceWriteAllowed({ actorKind: 'ai', action: 'commit' })).toThrow(/diff\/draft only/);
    expect(() => assertPlcFinanceWriteAllowed({ actorKind: 'external_system', action: 'post_entry' })).toThrow(/diff\/draft only/);
    expect(() => assertPlcFinanceWriteAllowed({ actorKind: 'human', action: 'write_external' })).toThrow(/first release/);
    expect(() => assertPlcFinanceWriteAllowed({ actorKind: 'human', action: 'post_entry' })).not.toThrow();
  });
});

describe('plc finance: stored-settings assessment wiring (PLC-069/070/071)', () => {
  const settings = {
    enabled: true,
    escalate_to: 'portfolio_owner',
    splitting_window_days: 30,
    caps: [
      { level: 'organisation' as const, dimension: 'cost' as const, source: 'org policy', relative_pct: 10, unit: 'LYD', locked: true },
      { level: 'stage' as const, dimension: 'cost' as const, source: 'stage plan', absolute: 20000, unit: 'LYD' },
    ],
  };
  it('judges from the stored caps only and writes nothing', () => {
    const ok = assessPlcToleranceFromSettings({
      settings, dimension: 'cost', baselineValue: 1000000,
      forecastDeviation: 15000, actualDeviation: 0, now: '2026-12-14T10:00:00Z',
    });
    expect(ok.tolerance.cap).toBe(20000);
    expect(ok.mayCommit).toBe(true);
    expect(ok.writes).toBe(false);
    const forecast = assessPlcToleranceFromSettings({
      settings, dimension: 'cost', baselineValue: 1000000,
      forecastDeviation: 25000, actualDeviation: 0, now: '2026-12-14T10:00:00Z',
    });
    expect(forecast.assessment.verdict).toBe('forecast_breach_escalate_before_commitment');
    expect(forecast.mayCommit).toBe(false);
    const actual = assessPlcToleranceFromSettings({
      settings, dimension: 'cost', baselineValue: 1000000,
      forecastDeviation: 0, actualDeviation: 21000, now: '2026-12-14T10:00:00Z',
      variance: { baselineVersion: 3, planned: 100000, forecast: 121000, actual: 121000, cause: 'price rise', impact: 'stage cost', correction: 'decision' },
    });
    expect(actual.assessment.verdict).toBe('actual_breach_stop_increasing_until_decision');
    expect(actual.variance?.opensDecision).toBe(true);
    expect(actual.variance?.rewritesBaseline).toBe(false);
  });
  it('disabled settings and a dimension with no stored cap refuse, never unlimited', () => {
    expect(() => assessPlcToleranceFromSettings({
      settings: { ...settings, enabled: false }, dimension: 'cost', baselineValue: 1000000,
      forecastDeviation: 0, actualDeviation: 0, now: '2026-12-14T10:00:00Z',
    })).toThrow(/disabled/);
    expect(() => assessPlcToleranceFromSettings({
      settings, dimension: 'time', baselineValue: 100,
      forecastDeviation: 0, actualDeviation: 0, now: '2026-12-14T10:00:00Z',
    })).toThrow(/safe default is closed/);
  });
  it('cumulative splitting inside the stored window blocks a silent commitment', () => {
    const req = (id: string, amount: number): PlcToleranceRequest => ({
      id, projectId: 'p1', stageCode: 'execution', wbsPackageId: 'w1', dimension: 'cost',
      amount, requesterId: 'u1', purpose: 'works', requestedAt: '2026-12-10T10:00:00Z',
    });
    const r = assessPlcToleranceFromSettings({
      settings, dimension: 'cost', baselineValue: 1000000,
      forecastDeviation: 12000, actualDeviation: 0,
      requests: [req('r1', 12000), req('r2', 12000)], now: '2026-12-14T10:00:00Z',
    });
    expect(r.splitting.splittingDetected).toBe(true);
    expect(r.mayCommit).toBe(false);
  });
});

import { assessPlcBudget, assessPlcReserveDrawdown } from '../src/pmo-baseline/plc-finance';

describe('plc finance: budget and reserve (initiation)', () => {
  const budget = {
    projectRef: 'PRJ-1', currency: 'USD', baseEstimate: 1000,
    contingencyReserve: 100, managementReserve: 50,
    fundingSource: 'Capital budget', fundingAmount: 1150,
    committed: 400, actual: 300, forecastAtCompletion: 1080,
  };
  it('builds baseline and total budget and names a funding gap', () => {
    expect(assessPlcBudget(budget)).toMatchObject({
      costBaseline: 1100, totalBudget: 1150, fundingGap: 0, verdict: 'within_budget',
      contingencyRemaining: 100, managementRemaining: 50,
    });
    expect(assessPlcBudget({ ...budget, fundingAmount: 1000 }).verdict).toBe('funding_gap');
    expect(assessPlcBudget({ ...budget, forecastAtCompletion: 1120 }).verdict)
      .toBe('forecast_over_baseline');
    expect(assessPlcBudget({ ...budget, forecastAtCompletion: 1200 }).verdict)
      .toBe('forecast_over_budget');
    expect(assessPlcBudget({ ...budget, contingencyDrawn: 150 }).errors)
      .toContain('contingency_overdrawn');
  });
  it('draws contingency inside tolerance and gates management reserve', () => {
    expect(assessPlcReserveDrawdown({ budget, reserve: 'contingency', amount: 40,
      requesterId: 'pm-1', withinTolerance: true }))
      .toMatchObject({ mayDraw: true, remainingAfter: 60, needsGovernanceDecision: false });
    expect(assessPlcReserveDrawdown({ budget, reserve: 'management', amount: 20,
      requesterId: 'pm-1', withinTolerance: true }).errors)
      .toContain('governance_decision_required');
    expect(assessPlcReserveDrawdown({ budget, reserve: 'management', amount: 20,
      requesterId: 'pm-1', withinTolerance: true,
      decision: { decision: 'timed_out', deciderId: 'dir-1', reference: 'DEC-1' } }).mayDraw)
      .toBe(false);
    expect(assessPlcReserveDrawdown({ budget, reserve: 'management', amount: 20,
      requesterId: 'pm-1', withinTolerance: true,
      decision: { decision: 'approved', deciderId: 'pm-1', reference: 'DEC-1' } }).errors)
      .toContain('decider_is_requester');
    expect(assessPlcReserveDrawdown({ budget, reserve: 'management', amount: 20,
      requesterId: 'pm-1', withinTolerance: true,
      decision: { decision: 'approved', deciderId: 'dir-1', reference: 'DEC-1' } }))
      .toMatchObject({ mayDraw: true, remainingAfter: 30 });
    expect(assessPlcReserveDrawdown({ budget, reserve: 'contingency', amount: 500,
      requesterId: 'pm-1', withinTolerance: true }).errors).toContain('reserve_insufficient');
  });
});

describe('INIT-02 business case finance limits (#3914 side)', () => {
  const base = { recommendedCost: 1000, recommendedBenefit: 1800, forecastCost: 1050,
    forecastBenefit: 1800, budgetCap: 2000, contingencyPct: 10, approvalLimit: 500,
    costTolerancePct: 10, benefitTolerancePct: 15, sensitivityPct: 20, commitmentAmount: 400 };
  it('within tolerance the PM manages; PMO controlling never overrides', () => {
    const r = assessPlcBusinessCaseFinance(base);
    expect(r.verdict).toBe('within_tolerance');
    expect(r.contingencyAmount).toBe(100);
    expect(r.headroom).toBe(950);
    expect(r.sensitivity.downsideNet).toBeLessThan(r.sensitivity.baseNet);
    expect(r.pmoControlling).toEqual({ governsAbovePm: true, overridesSponsor: false,
      overridesBoard: false, overridesIndependentAcceptance: false });
    expect(r.silenceIsApproval).toBe(false);
    expect(r.writes).toBe(false);
  });
  it('forecast tolerance/approval breach escalates to the lead Sponsor before commitment', () => {
    expect(assessPlcBusinessCaseFinance({ ...base, forecastCost: 1200 }))
      .toMatchObject({ verdict: 'escalate_before_commitment', escalateTo: 'lead_sponsor' });
    expect(assessPlcBusinessCaseFinance({ ...base, commitmentAmount: 600 }).reasons)
      .toContain('approval_limit_breach');
    expect(assessPlcBusinessCaseFinance({ ...base, forecastBenefit: 1400 }).reasons)
      .toContain('benefit_tolerance_breach');
  });
  it('budget-cap breach stops until an Executive/board decision; unset cap refuses', () => {
    expect(assessPlcBusinessCaseFinance({ ...base, forecastCost: 2500 }))
      .toMatchObject({ verdict: 'stop_until_decision', escalateTo: 'executive_board' });
    expect(() => assessPlcBusinessCaseFinance({ ...base, budgetCap: 0 })).toThrow(/never unlimited/);
    expect(() => assessPlcBusinessCaseFinance({ ...base, approvalLimit: 3000 })).toThrow(/approval limit/);
  });
});

describe('INIT-02 business case finance assess door schema (#3914)', () => {
  it('strict schema accepts the assess body and refuses forged fields', async () => {
    const { plcBusinessCaseFinanceAssessSchema } =
      await import('../src/pmo-baseline/pmo-baseline.schema');
    const body = { recommended_cost: 1000, recommended_benefit: 1800,
      forecast_cost: 1050, forecast_benefit: 1800, budget_cap: 2000,
      contingency_pct: 10, approval_limit: 500, cost_tolerance_pct: 10,
      benefit_tolerance_pct: 15, sensitivity_pct: 20, commitment_amount: 400 };
    expect(plcBusinessCaseFinanceAssessSchema.safeParse(body).success).toBe(true);
    expect(plcBusinessCaseFinanceAssessSchema.safeParse(
      { ...body, escalate_to: 'pmo' }).success).toBe(false);
    expect(plcBusinessCaseFinanceAssessSchema.safeParse(
      { ...body, budget_cap: -1 }).success).toBe(false);
    expect(plcBusinessCaseFinanceAssessSchema.safeParse(
      { ...body, sensitivity_pct: 5000 }).success).toBe(false);
  });
});
