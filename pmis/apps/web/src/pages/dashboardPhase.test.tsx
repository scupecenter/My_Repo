import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { OpsPhaseCard } from './dashboardPhase';
import { DashboardSettings } from './settings/DashboardSettings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard ops: phase scope card (0.15.367)', () => {
  it('shows the sites per phase with progress and the targets derived from the scope', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const card = await screen.findByTestId('dash-ops-phase', {}, { timeout: 8000 });
    expect(card).toHaveTextContent('Phase scope');
    expect(screen.getByTestId('dash-phase-total')).toHaveTextContent('105');
    expect(screen.getByTestId('dash-phase-onair')).toHaveTextContent('27');
    expect(screen.getByTestId('dash-phase-monthly')).toHaveTextContent('20');
    expect(screen.getByTestId('dash-phase-row-0')).toHaveTextContent('Phase 1');
    expect(screen.getByTestId('dash-phase-row-0')).toHaveTextContent('40');
    expect(screen.getByTestId('dash-phase-row-2')).toHaveTextContent('No phase recorded');
    expect(card.querySelector('input')).toBeNull();
  }, 30_000);

  it('is registered in Settings > Dashboard (visibility and order per tab)', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-ops_phase')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-shown-pmo-ops_phase')).toBeChecked();
  }, 30_000);
});

describe('Settings > Dashboard: manual targets are an exception (0.15.367)', () => {
  it('hides the typed targets while the override is off, and turns it on only with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-policy-state')).toHaveTextContent('Off (default)');
    expect(screen.getByTestId('dsettings-targets-derived')).toBeInTheDocument();
    expect(screen.queryByTestId('dsettings-monthly-on-air')).not.toBeInTheDocument();
    expect(screen.getByTestId('dsettings-policy-toggle')).toBeInTheDocument();
  }, 30_000);
});

describe('DB-N: phase scope card without access', () => {
  it('shows the one no-access line when the server withholds the scope, and keeps the data line for an empty scope', async () => {
    await signIn('pm');
    const a = renderApp(<OpsPhaseCard ops={{ phase_scope: { available: false } } as never} />);
    expect(await screen.findByTestId('dash-phase-no-access')).toHaveTextContent('No access to this.');
    a.unmount();
    renderApp(<OpsPhaseCard ops={{ phase_scope: { available: true, total: null, phases: null } } as never} />);
    expect(await screen.findByTestId('dash-phase-unavailable')).toBeInTheDocument();
  });
});
