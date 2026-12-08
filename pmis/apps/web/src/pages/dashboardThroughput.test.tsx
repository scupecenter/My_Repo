import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { ThroughputCard } from './dashboardThroughput';

vi.mock('@/api/dashboardThroughput', () => ({
  useDashboardThroughput: () => ({
    data: {
      ref_date: '2026-12-04', week_start: 'monday', weeks: 3,
      series: [{ milestone: 'MS4', milestone_name: 'Site RFI', milestone_name_ar: 'جاهزية الموقع', applicable: 10, done: 6,
        weeks: [{ week: '2026-11-16', partial: false, n: 2 }, { week: '2026-11-23', partial: false, n: 0 }, { week: '2026-11-30', partial: true, n: 3 }] }],
    },
  }),
}));

describe('Dashboard: weekly throughput (SC-09)', () => {
  it('draws the weekly bars per milestone with the period and current-week totals', async () => {
    renderApp(<ThroughputCard q={{}} />, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-throughput-bars-MS4')).toBeInTheDocument();
    expect(screen.getByTestId('dash-throughput-sum-MS4')).toHaveTextContent('5 in the period, 3 this week');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('throughput');
  });
});
