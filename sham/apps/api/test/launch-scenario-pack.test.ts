import { describe, expect, it } from 'vitest';
import { canPromote, readinessBand, readinessPct, scenarioDeltas, scenarioScores } from '../src/pmo-wbs/launch-scenario.rules';
describe('launch and scenario pack (10946)', () => {
  it('computes material readiness by site/wave and bands it', () => {
    expect(readinessPct([{ required: 10, delivered: 8 }, { required: 10, delivered: 12 }])).toBe(90);
    expect(readinessPct([])).toBeNull();
    expect(readinessBand(100)).toBe('ready'); expect(readinessBand(80)).toBe('amber'); expect(readinessBand(50)).toBe('red');
  });
  it('compares scenarios against the baseline and scores the set', () => {
    const a = { code: 'A', cost: 100, finishDate: '2027-01-01', siteCount: 10, riskScore: 50, benefitScore: 50 };
    const b = { code: 'B', cost: 120, finishDate: '2026-12-01', siteCount: 12, riskScore: 40, benefitScore: 70 };
    expect(scenarioDeltas(a, b)).toEqual({ code: 'B', costDelta: 20, finishDeltaDays: -31, siteCountDelta: 2 });
    const scores = scenarioScores([a, b]);
    expect(scores.B ?? 0).toBeGreaterThan(scores.A ?? 0);
  });
  it('promotes only an approved scenario and only with can_approve', () => {
    expect(canPromote('approved', true)).toBe(true);
    expect(canPromote('draft', true)).toBe(false);
    expect(canPromote('approved', false)).toBe(false);
  });
});
