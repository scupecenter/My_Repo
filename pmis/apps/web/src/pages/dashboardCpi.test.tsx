import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { CpiCard } from './dashboardCpi';

const line = (ref: string, label: string, planned: number, actual: number, ev: number | null) => ({
  scope: 'site', ref, label, note: null, planned, actual, paid: 0, open: 0, variance: planned - actual, used_pct: null, invoices: 1, over: actual > planned,
  progress_pct: 50, ev, cpi: ev == null || actual === 0 ? null : ev / actual, eac: null, vac: null,
});
const use = (body: object) => server.use(http.get(`${API_BASE}/finance-hub/budget`, () => HttpResponse.json(body)));

describe('CPI dashboard card', () => {
  it('shows the portfolio CPI with its label and explanation and the lowest lines', async () => {
    await signIn('pm');
    use({ available: true, currency: 'LYD', lines: [line('11111111-1111-4111-8111-111111111111', 'Site A', 1000, 800, 400), line('22222222-2222-4222-8222-222222222222', 'Site B', 1000, 200, 300)], totals: { site: { planned: 2000, actual: 1000, paid: 0 }, party: { planned: 0, actual: 0, paid: 0 } } });
    renderApp(<CpiCard />);
    expect(await screen.findByTestId('dash-cpi-reading-value')).toHaveTextContent('0.70');
    expect(screen.getByTestId('dash-cpi-reading-label')).toHaveTextContent('Over budget');
    expect(screen.getByTestId('dash-cpi-reading-explain')).toBeInTheDocument();
    expect(screen.getByTestId('dash-cpi-worst').querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByTestId('dash-cpi-worst').querySelector('li')).toHaveTextContent('Site A');
  });

  it('renders nothing when the report is not available to the caller', async () => {
    await signIn('pm');
    use({ available: false, currency: 'LYD', lines: [], totals: null });
    renderApp(<CpiCard />);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.queryByTestId('dash-cpi')).toBeNull();
  });
});
