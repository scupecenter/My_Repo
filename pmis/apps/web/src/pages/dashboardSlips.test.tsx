import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS, orderedVisible, tabRows } from './dashboardLayout';
import { SlipsCard } from './dashboardSlips';

vi.mock('@/api/dashboardSlips', () => ({
  useDashboardSlips: () => ({
    data: {
      ref_date: '2026-12-04', limit: 20, total: 2,
      items: [
        { site_id: 'a', site_code: 'S-1', region_id: 1, region_name: 'Tripoli', region_name_ar: 'طرابلس', milestone: 'MS1', milestone_name: 'Site release', milestone_name_ar: 'إطلاق الموقع', baseline: '2026-10-01', actual: null, slip_days: 64 },
        { site_id: 'b', site_code: 'S-2', region_id: 1, region_name: 'Tripoli', region_name_ar: 'طرابلس', milestone: 'MS2', milestone_name: 'Survey', milestone_name_ar: 'المسح', baseline: '2026-10-01', actual: '2026-10-03', slip_days: 2 },
      ],
    },
  }),
}));

describe('Dashboard: biggest slips card (SC-18)', () => {
  it('lists each slipped milestone with its baseline, actual (or open) and slip', async () => {
    renderApp(<SlipsCard q={{}} />, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-slips-total')).toHaveTextContent('Showing 2 of 2');
    expect(screen.getByTestId('dash-slips-row-S-1-MS1')).toHaveTextContent('Open');
    expect(screen.getByTestId('dash-slips-row-S-1-MS1')).toHaveTextContent('64');
    expect(screen.getByTestId('dash-slips-row-S-2-MS2')).toHaveTextContent('Survey');
  });

  it('is off until a layout lists it: unlisted it is hidden, listed it is shown, hidden stays hidden', () => {
    expect(DEFAULT_OFF_CARDS).toContain('slips');
    const cards = ['headline', 'slips'];
    expect(orderedVisible(undefined, cards)).toEqual(['headline']);
    expect(orderedVisible({ order: ['slips', 'headline'], hidden: [] }, cards)).toEqual(['slips', 'headline']);
    expect(orderedVisible({ order: ['headline'], hidden: ['slips'] }, cards)).toEqual(['headline']);
    expect(tabRows(undefined, cards).find((r) => r.code === 'slips')?.shown).toBe(false);
  });
});
