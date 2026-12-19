import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { BurnupCard } from './dashboardBurnup';

vi.mock('@/api/dashboardBurnup', () => ({
  useDashboardBurnup: () => ({
    data: {
      ref_date: '2026-12-04', week_start: 'monday', rate_weeks: 8,
      series: [
        { milestone: 'MS4', milestone_name: 'Site RFI', milestone_name_ar: 'جاهزية الموقع', applicable: 10, done: 4, remaining: 6, rate: 1.5, ecd: '2027-01-04',
          weeks: [
            { week: '2026-11-23', baseline: 3, actual: 3, forecast: null },
            { week: '2026-11-30', baseline: 5, actual: 4, forecast: 4 },
            { week: '2026-12-07', baseline: 7, actual: null, forecast: 6 },
          ] },
        { milestone: 'MS6', milestone_name: 'On-Air', milestone_name_ar: 'التشغيل', applicable: 5, done: 5, remaining: 0, rate: 0, ecd: null,
          weeks: [{ week: '2026-11-30', baseline: 5, actual: 5, forecast: null }] },
      ],
    },
  }),
}));

describe('Dashboard: RFI and On-Air against baseline (OV-10)', () => {
  it('draws one chart per milestone with the summary, the ECD or Complete', async () => {
    renderApp(<BurnupCard q={{}} />, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-burnup-chart-MS4')).toBeInTheDocument();
    expect(screen.getByTestId('dash-burnup-sum-MS4')).toHaveTextContent('4 of 10 done, 6 remaining, 1.5 sites per week');
    expect(screen.getByTestId('dash-burnup-sum-MS4')).toHaveTextContent('ECD');
    expect(screen.getByTestId('dash-burnup-sum-MS6')).toHaveTextContent('Complete');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('burnup');
  });
});
