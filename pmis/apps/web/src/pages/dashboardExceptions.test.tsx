import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { ExceptionsCard } from './dashboardExceptions';

vi.mock('@/api/dashboardExceptions', () => ({
  useDashboardExceptions: () => ({
    data: {
      rules: { expiry_days: 30, aged_days: 30 },
      items: [
        { key: 'sites_on_hold', area: 'sites', indicator: 'on_hold', base: 200, count: 8, pct: 4, link: '/sites?overall_status=on_hold' },
        { key: 'permits_expiring', area: 'permits', indicator: 'expiring', base: 50, count: 3, pct: 6, link: '/registers/permits' },
      ],
    },
  }),
}));

describe('Dashboard: Exceptions and Alerts (DB-05)', () => {
  it('shows area, indicator, base, count and percent, each row linking to the list behind it', async () => {
    renderApp(<ExceptionsCard />, { route: '/dashboard' });
    const r = await screen.findByTestId('dash-exceptions-row-sites_on_hold');
    expect(r).toHaveTextContent('8');
    expect(r).toHaveTextContent('4%');
    expect(screen.getByTestId('dash-exceptions-link-sites_on_hold')).toHaveAttribute('href', '/sites?overall_status=on_hold');
    expect(screen.getByTestId('dash-exceptions-row-permits_expiring')).toHaveTextContent('30');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('exceptions');
  });
});
