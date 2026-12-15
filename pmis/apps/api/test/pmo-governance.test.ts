import { describe, expect, it } from 'vitest';
import { delegationDecision, irr, npv, paybackPeriods, redNarrativeErrors, withinTolerance } from '../src/pmo-features/pmo-governance.rules';

describe('PMO governance (9922)', () => {
  const flows = [{ period: 0, amount: -1000 }, { period: 1, amount: 400 }, { period: 2, amount: 400 }, { period: 3, amount: 400 }];
  it('computes NPV, IRR and payback', () => {
    expect(npv(flows, 0)).toBe(200);
    expect(npv(flows, 10)).toBeCloseTo(-5.26, 1);
    expect(irr(flows)).toBeGreaterThan(9);
    expect(irr(flows)).toBeLessThan(10);
    expect(irr([{ period: 0, amount: 100 }])).toBeNull();
    expect(paybackPeriods(flows)).toBe(3);
  });
  it('decides delegation and tolerance by exception', () => {
    expect(delegationDecision(null, 10).allowed).toBe(false);
    expect(delegationDecision({ limit_amount: 500, requires_second_approval_above: 200 }, 300))
      .toEqual({ allowed: true, second_approval_required: true, reason: 'within_limit' });
    expect(withinTolerance(12, 10, null, null)).toBe(false);
    expect(withinTolerance(-8, 10, 5, 10)).toBe(true);
  });
  it('requires the red narrative, recovery plan and decision', () => {
    expect(redNarrativeErrors({ overall: 'green' }, '', '', '', 80)).toEqual([]);
    expect(redNarrativeErrors({ overall: 'red' }, 'short', '', '', 80))
      .toEqual(['narrative_too_short', 'recovery_plan_required', 'decision_needed_required']);
  });
});
