import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ContractorsReports } from './ContractorsReports';
import { SettingsRoutes } from './settings/Settings';

/** Contract 0.15.89: the contractor performance view (read only) and its thresholds in Settings. */
describe('Contractor performance', () => {
  it('shows each contractor with its measures, computed and read only', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    expect(await screen.findByTestId('cr-performance')).toBeInTheDocument();
    expect(await screen.findByTestId('perf-Delta Build')).toHaveTextContent('42');
    expect(screen.getByTestId('perf-level-Delta Build')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('perf-level-Omega Works')).toHaveAttribute('data-level', 'ok');
    expect(screen.getByTestId('cr-performance').querySelectorAll('button, input')).toHaveLength(0);
  });

  it('a dashboard link carries the region: the report is asked for it and the chip removes it (0.15.2002)', async () => {
    await signIn('pm');
    let seen: string | null = null;
    server.use(http.get(`${API_BASE}/reports/contractor-performance`, ({ request }) => {
      seen = new URL(request.url).searchParams.get('region_id');
      return HttpResponse.json({ as_of: '2026-12-02T00:00:00.000Z', thresholds: {}, items: [] });
    }));
    renderApp(<Routes><Route path="/companies" element={<ContractorsReports section="ranking" />} /></Routes>, { route: '/companies?tab=ranking&region_id=6' });
    expect(await screen.findByTestId('perf-region-chip')).toHaveTextContent('Region:');
    await waitFor(() => expect(seen).toBe('6'));
    fireEvent.click(screen.getByTestId('perf-region-clear'));
    await waitFor(() => expect(seen).toBeNull());
    expect(screen.queryByTestId('perf-region-chip')).toBeNull();
  });

  it('an admin changes the thresholds with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const amber = await screen.findByTestId('cperf-snag_overdue_pct-amber');
    expect(amber).toHaveValue(10);
    expect(screen.getByTestId('cperf-save')).toBeDisabled();
    fireEvent.change(amber, { target: { value: '15' } });
    fireEvent.click(screen.getByTestId('cperf-save'));
    expect(await screen.findByTestId('cperf-dialog')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('cperf-dialog')).toBeInTheDocument());
  });

  it('refuses a red below the amber before saving', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const red = await screen.findByTestId('cperf-quality_fail_pct-red');
    fireEvent.change(red, { target: { value: '5' } });
    expect(screen.getByTestId('cperf-save')).toBeDisabled();
  });
});
