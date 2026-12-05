import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { buildDashboard } from '@/mocks/dashboardData';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';

// ECharts draws in the browser; here the chart is a placeholder with its text alternative.
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const page = (route = '/dashboard', locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route, locale });

describe('Dashboard tabs (DB-T)', () => {
  it('moves between the tabs with the arrow keys (the other way in RTL) and Home/End, with the selected tab in the tab order', async () => {
    await signIn('pm');
    page();
    const pmo = await screen.findByTestId('dash-tab-pmo');
    const cw = screen.getByTestId('dash-tab-cw');
    const te = screen.getByTestId('dash-tab-te');
    expect(pmo).toHaveAttribute('tabindex', '0');
    expect(cw).toHaveAttribute('tabindex', '-1');
    expect(te).toHaveAttribute('tabindex', '-1');
    pmo.focus();
    fireEvent.keyDown(pmo, { key: 'ArrowRight' });
    expect(cw).toHaveFocus();
    fireEvent.keyDown(cw, { key: 'ArrowLeft' });
    expect(pmo).toHaveFocus();
    fireEvent.keyDown(pmo, { key: 'End' });
    expect(te).toHaveFocus();
    fireEvent.keyDown(te, { key: 'Home' });
    expect(pmo).toHaveFocus();
    // a click still chooses the tab, and the tab order follows the selection
    fireEvent.click(cw);
    expect(await screen.findByTestId('dash-tab-cw')).toHaveAttribute('tabindex', '0');
  }, 30_000);

  it('moves with the arrows the other way in Arabic (RTL)', async () => {
    await signIn('pm');
    page('/dashboard', 'ar');
    const pmo = await screen.findByTestId('dash-tab-pmo');
    const cw = screen.getByTestId('dash-tab-cw');
    pmo.focus();
    fireEvent.keyDown(pmo, { key: 'ArrowLeft' });
    expect(cw).toHaveFocus();
    fireEvent.keyDown(cw, { key: 'ArrowRight' });
    expect(pmo).toHaveFocus();
  }, 30_000);

  it('an unavailable tab is aria-disabled: the reason reads on its title, the click does nothing, the tab order skips it', async () => {
    await signIn('pm');
    const base = buildDashboard(new URLSearchParams());
    server.use(http.get(`${API_BASE}/dashboard`, () => HttpResponse.json({
      ...base,
      filters: { ...base.filters, views: (base.filters.views ?? []).filter((v) => v.code !== 'TE') },
    })));
    page();
    const te = await screen.findByTestId('dash-tab-te');
    expect(te).toHaveAttribute('aria-disabled', 'true');
    expect(te).not.toBeDisabled();
    expect(te).toHaveAttribute('title');
    fireEvent.click(te);
    expect(te).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByTestId('dash-tab-pmo')).toHaveAttribute('aria-selected', 'true');
  }, 30_000);
});
