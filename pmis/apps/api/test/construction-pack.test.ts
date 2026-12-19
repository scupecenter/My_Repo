import { describe, expect, it } from 'vitest';
import { finalAccountBalance, isOverdue, ltifr, noticeDeadline, recoveryPct } from '../src/contract-lifecycle/construction-pack.rules';
describe('construction pack (9927)', () => {
  it('computes EOT and claim notice deadlines from the configured days', () => {
    expect(noticeDeadline('2026-01-01', 28)).toBe('2026-01-29');
    expect(isOverdue('2026-01-29', false, '2026-01-30')).toBe(true);
    expect(isOverdue('2026-01-29', true, '2026-01-30')).toBe(false);
  });
  it('computes LTIFR, final-account balance and recovery percent', () => {
    expect(ltifr(2, 500000)).toBe(4); expect(ltifr(1, 0)).toBeNull();
    expect(finalAccountBalance({ original: 1000, variations: 100, claims: 50, deductions: 30, previouslyPaid: 900 })).toBe(220);
    expect(recoveryPct(20, 15)).toBe(75); expect(recoveryPct(0, 0)).toBe(100);
  });
});
