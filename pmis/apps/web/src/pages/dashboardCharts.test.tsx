import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { treemapLabelText } from './dashboardCharts';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

describe('Dashboard: treemap label size (N-035)', () => {
  it('hides the label of a tile that is too small and keeps the others', () => {
    expect(treemapLabelText('Completed', 50, 100)).toBe('Completed');
    expect(treemapLabelText('Completed', 3, 100)).toBe('');
    expect(treemapLabelText('Completed', 4, 100)).toBe('Completed');
    expect(treemapLabelText('x', 0, 0)).toBe('');
  });
});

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
