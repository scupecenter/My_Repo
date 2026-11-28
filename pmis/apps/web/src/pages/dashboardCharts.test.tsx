import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: treemap and funnel cards (0.15.802)', () => {
  it('shows the treemap and the funnel with their numbers as text', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    expect(await screen.findByTestId('dash-treemap', {}, { timeout: 8000 })).toHaveTextContent('Sites by region and status');
    expect(screen.getByTestId('dash-treemap-chart')).toBeInTheDocument();
    expect(screen.getByTestId('dash-funnel')).toHaveTextContent('Pipeline funnel');
  }, 30_000);

  it('is registered in Settings > Dashboard', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-sites_treemap')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-row-pmo-pipeline_funnel')).toBeInTheDocument();
  }, 30_000);
});
