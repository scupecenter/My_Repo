import { describe, expect, it } from 'vitest';
import { appetiteCheck, expectedMonetaryValue } from '../src/pmo-risk/pmo-risk.rules';

describe('risk appetite and reserve (9924)', () => {
  it('computes expected monetary value', () => {
    expect(expectedMonetaryValue([
      { probability_pct: 50, impact_amount: 1000 },
      { probability_pct: 10, impact_amount: 5000 },
    ])).toBe(1000);
  });
  it('checks appetite limits and reserve adequacy', () => {
    const r = appetiteCheck({ exposure: 1200, maxExposure: 1000, criticalRisks: 1, maxCriticalRisks: 2,
      reserveRemaining: 800, risks: [{ probability_pct: 50, impact_amount: 2000 }] });
    expect(r.within_appetite).toBe(false);
    expect(r.reserve_adequate).toBe(false);
    expect(r.reserve_shortfall).toBe(200);
    expect(appetiteCheck({ exposure: 10, maxExposure: null, criticalRisks: 0, maxCriticalRisks: null,
      reserveRemaining: 100, risks: [] }).within_appetite).toBe(true);
  });
});
