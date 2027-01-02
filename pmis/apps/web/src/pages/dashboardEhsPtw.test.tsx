import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

// ECharts draws in the browser; here the chart is a placeholder with its text alternative.
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const dashPage = () =>
  renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });

describe('Dashboard: EHS / Permit to Work live card (0.15.4136, ISDP-06)', () => {
  it('shows the live figures from GET /dashboard/ehs-ptw, with no hand-written numbers', async () => {
    await signIn('pm');
    dashPage();
    const card = await screen.findByTestId('dash-ehs-ptw', {}, { timeout: 8000 });
    expect(card).toHaveTextContent('EHS / Permit to Work');
    expect(await screen.findByTestId('dash-ehs-ptw-active', {}, { timeout: 8000 })).toHaveTextContent('6');
    expect(screen.getByTestId('dash-ehs-ptw-stop_work')).toHaveTextContent('1');
    expect(screen.getByTestId('dash-ehs-ptw-expired_open')).toHaveTextContent('1');
    expect(screen.getByTestId('dash-ehs-ptw-extensions')).toHaveTextContent('3');
    expect(screen.getByTestId('dash-ehs-ptw-expiring_7d')).toHaveTextContent('2');
    expect(screen.getByTestId('dash-ehs-ptw-certificates_expiring')).toHaveTextContent('5');
    expect(screen.getByTestId('dash-ehs-ptw-certificates_expired')).toHaveTextContent('2');
    expect(screen.getByTestId('dash-ehs-ptw-ppe_due')).toHaveTextContent('7');
    expect(screen.getByTestId('dash-ehs-ptw-status-Active')).toHaveTextContent('6');
    expect(screen.getByTestId('dash-ehs-ptw-status-Requested')).toHaveTextContent('4');
  }, 30_000);

  it('is registered in Settings > Dashboard (visibility and order per tab)', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-ehs_ptw')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-row-cw-ehs_ptw')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-row-te-ehs_ptw')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-shown-pmo-ehs_ptw')).toBeChecked();
  }, 30_000);
});
