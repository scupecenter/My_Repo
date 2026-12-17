import { describe, expect, it } from 'vitest';
import type { RegisterRecord } from '@/api/types';
import { groupBenefitsByPortfolio } from './PmoBenefits';

const rec = (id: string, data: Record<string, unknown>) =>
  ({ id, data }) as unknown as RegisterRecord;

/** PMO benefits portfolio page aggregation (acceptance: benefits portfolio page). */
describe('groupBenefitsByPortfolio', () => {
  it('groups by portfolio_code with totals, at-risk and due-review counts', () => {
    const groups = groupBenefitsByPortfolio([
      rec('1', { portfolio_code: 'PF-1', target_value: 100, realized_value: 40, status: 'Realizing', next_review_date: '2026-12-20' }),
      rec('2', { portfolio_code: 'PF-1', target_value: 50, realized_value: 5, status: 'AtRisk', next_review_date: '2026-12-01' }),
      rec('3', { portfolio_code: '', target_value: 10, realized_value: 10, status: 'Realized' }),
      rec('4', { target_value: 'x', realized_value: null, status: 'Planned', next_review_date: '2026-12-13' }),
    ], '2026-12-13');
    expect(groups.map((g) => g.portfolioCode)).toEqual(['', 'PF-1']);
    const pf1 = groups[1];
    expect(pf1.count).toBe(2);
    expect(pf1.target).toBe(150);
    expect(pf1.realized).toBe(45);
    expect(pf1.atRisk).toBe(1);
    expect(pf1.dueReviews).toBe(1);
    const unassigned = groups[0];
    expect(unassigned.count).toBe(2);
    expect(unassigned.target).toBe(10);
    expect(unassigned.dueReviews).toBe(1);
  });

  it('returns no groups for no records', () => {
    expect(groupBenefitsByPortfolio([], '2026-12-13')).toEqual([]);
  });
});
