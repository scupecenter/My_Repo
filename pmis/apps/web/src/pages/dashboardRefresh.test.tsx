import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { isLiveDashboardKey, readRefreshMinutes, refreshMs, REFRESH_MIN_MS } from './dashboardRefresh';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard refresh (DB-5/7)', () => {
  afterEach(() => localStorage.removeItem('dash.refreshMin'));

  it('is on every 5 minutes by default, never faster than 30 seconds, and skips the snapshot cards', () => {
    expect(readRefreshMinutes()).toBe(5);
    expect(refreshMs(5)).toBe(300_000);
    expect(refreshMs(0)).toBe(0);
    expect(refreshMs(0.1)).toBe(REFRESH_MIN_MS);
    expect(isLiveDashboardKey(['dashboard-ops', {}])).toBe(true);
    expect(isLiveDashboardKey(['project-status-snapshots', ''])).toBe(false);
    expect(isLiveDashboardKey(['dashboard-sparklines'])).toBe(false);
  });

  it('shows the last updated time, a refresh button and the period choice', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-updated', {}, { timeout: 8000 })).toHaveTextContent('Updated');
    expect(screen.getByTestId('dash-refresh-auto')).toHaveValue('5');
    await u.selectOptions(screen.getByTestId('dash-refresh-auto'), '0');
    expect(localStorage.getItem('dash.refreshMin')).toBe('0');
    await u.click(screen.getByTestId('dash-refresh-now'));
    expect(screen.getByTestId('dash-updated')).toBeInTheDocument();
  }, 30_000);
});
