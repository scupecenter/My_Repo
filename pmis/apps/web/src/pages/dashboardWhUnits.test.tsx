import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { DEFAULT_OFF_CARDS } from './dashboardLayout';
import { WhUnitsCard } from './dashboardWhUnits';

vi.mock('@/api/dashboardWhUnits', () => ({
  useDashboardWhUnits: () => ({
    data: {
      project_wide: true,
      items: [
        { need_unit: 'Unit A', need_group: 'Cambium Sector', sites: 10, need: 10, dispatched: 4, remaining: 6, available: 2, shortfall: 4, pending_sites: 1 },
        { need_unit: 'Unit B', need_group: 'Intracom Sector', sites: 10, need: 20, dispatched: 20, remaining: 0, available: 5, shortfall: 0, pending_sites: 0 },
      ],
    },
  }),
}));

describe('Dashboard: WH Complete Units (PX-07)', () => {
  it('shows need, dispatched, remaining, available and shortfall per unit', async () => {
    renderApp(<WhUnitsCard />, { route: '/dashboard' });
    const r = await screen.findByTestId('dash-whunits-row-Unit A');
    expect(r).toHaveTextContent('Cambium Sector');
    expect(r.querySelector('td')?.getAttribute('title')).toContain('1');
    expect(r.textContent).toContain('4');
    expect(screen.getByTestId('dash-whunits-row-Unit B')).toHaveTextContent('Intracom Sector');
  });
  it('is off by default', () => {
    expect(DEFAULT_OFF_CARDS).toContain('whunits');
  });
});
