import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Dashboard } from './Dashboard';
import { DashboardSettings } from './settings/DashboardSettings';

// ECharts draws in the browser; here the chart is a placeholder with its text alternative.
vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

const dashPage = () =>
  renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });

describe('Dashboard progress curve card (dashboard proposals item 2)', () => {
  it('shows planned vs actual, the plan index, the weekly velocity and the 100% forecast of the saved snapshots', async () => {
    await signIn('pm');
    dashPage();
    // the first render of the whole Dashboard is slow under CI load (1000 ms default is not enough)
    const card = await screen.findByTestId('dash-scurve', {}, { timeout: 8000 });
    expect(card).toHaveTextContent('Progress curve');
    expect(await screen.findByTestId('dash-scurve-actual')).toHaveTextContent('76.5%');
    expect(screen.getByTestId('dash-scurve-planned')).toHaveTextContent('90%');
    expect(screen.getByTestId('dash-scurve-spi')).toHaveTextContent('0.850');
    expect(screen.getByTestId('dash-scurve-velocity')).toHaveTextContent('+3.1%/week');
    // (100 - 76.5) at 3.125 %/week = 52.64 -> 53 days after the 2026-11-19 snapshot
    expect(screen.getByTestId('dash-scurve-forecast')).toHaveTextContent('Jan 11, 2027');
    expect(screen.getByTestId('dash-scurve-basis')).toHaveTextContent('14 saved weekly snapshots');
    expect(screen.getByTestId('dash-scurve-chart')).toHaveAttribute('role', 'img');
  }, 30_000);

  it('is registered in Settings > Dashboard (visibility and order per tab)', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/dashboard" element={<DashboardSettings />} /></Routes>, { route: '/settings/dashboard' });
    expect(await screen.findByTestId('dsettings-row-pmo-ops_scurve')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-row-cw-ops_scurve')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-row-te-ops_scurve')).toBeInTheDocument();
    expect(screen.getByTestId('dsettings-shown-pmo-ops_scurve')).toBeChecked();
  }, 30_000);

  it('has the same dash.scurve keys in English and Arabic', () => {
    const keys = (d: unknown) => Object.keys((d as Record<string, Record<string, Record<string, unknown>>>).dash.scurve).sort();
    expect(keys(ar)).toEqual(keys(en));
  });
  it('with the source at tasks plus daily reports it draws the computed weeks and says which source fed the latest week (0.15.1191)', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/curve-source');
    await api.put('/settings/dashboard/curve-source', { version: cur.version, body: { source: 'tasks_reports', reason: 'Curve reads the daily reports' } });
    dashPage();
    await screen.findByTestId('dash-scurve', {}, { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId('dash-scurve-source')).toHaveTextContent('2 site(s) taken from a daily report'), { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId('dash-scurve-actual')).toHaveTextContent('19%'), { timeout: 8000 });
  }, 30_000);
  it('with the source at task data it draws the computed weeks instead of the saved snapshots (0.15.1190)', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/dashboard/curve-source');
    await api.put('/settings/dashboard/curve-source', { version: cur.version, body: { source: 'tasks', reason: 'Curve reads task data' } });
    dashPage();
    await screen.findByTestId('dash-scurve', {}, { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId('dash-scurve-actual')).toHaveTextContent('19%'), { timeout: 8000 });
    expect(screen.getByTestId('dash-scurve-planned')).toHaveTextContent('24%');
    const back = await api.get<{ version: number }>('/settings/dashboard/curve-source');
    await api.put('/settings/dashboard/curve-source', { version: back.version, body: { source: 'snapshots', reason: 'Back to the snapshots' } });
  }, 30_000);
});
