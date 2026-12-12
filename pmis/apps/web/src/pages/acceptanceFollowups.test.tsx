import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { ACCEPTANCE_SEED, parseGateCodes } from '@/api/acceptance';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ContractorPerformance } from './ContractorPerformance';
import { SettingsRoutes } from './settings/Settings';

/** G-2 follow-ups (migration 1421): the three switches are off by default; the first-time pass rate shows in the contractor report only when it is on. */
describe('Acceptance tests follow-ups', () => {
  it('everything is off by default', () => {
    expect(ACCEPTANCE_SEED.fail_opens_snag).toBe(false);
    expect(ACCEPTANCE_SEED.gate_requires_pass).toBe(false);
    expect(ACCEPTANCE_SEED.pass_rate_in_report).toBe(false);
    expect(ACCEPTANCE_SEED.gate_codes).toEqual([]);
  });

  it('reads gate codes from a typed list', () => {
    expect(parseGateCodes('G1, G2;G1\n G3 ,')).toEqual(['G1', 'G2', 'G3']);
    expect(parseGateCodes('')).toEqual([]);
  });

  it('shows the three switches off, with the pass-rate limits, in Settings > Registers > Acceptance tests', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/acceptance' });
    expect(await screen.findByTestId('page-acc')).toBeInTheDocument();
    expect(screen.getByTestId('acc-fail-snag')).not.toBeChecked();
    expect(screen.getByTestId('acc-gate')).not.toBeChecked();
    expect(screen.getByTestId('acc-rate')).not.toBeChecked();
    expect(screen.getByTestId('acc-amber')).toHaveValue(90);
    expect(screen.getByTestId('acc-red')).toHaveValue(75);
    expect(screen.getByTestId('acc-save')).toBeDisabled();
  });

  it('refuses a red limit above the amber limit before saving, and a snag switch without a type', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/acceptance' });
    const red = await screen.findByTestId('acc-red');
    fireEvent.change(red, { target: { value: '95' } });
    expect(await screen.findByTestId('acc-rate-bad')).toBeInTheDocument();
    expect(screen.getByTestId('acc-save')).toBeDisabled();
    fireEvent.change(red, { target: { value: '70' } });
    fireEvent.click(screen.getByTestId('acc-fail-snag'));
    expect(await screen.findByTestId('acc-snag-incomplete')).toBeInTheDocument();
    expect(screen.getByTestId('acc-save')).toBeDisabled();
  });

  it('saves the gate list with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/acceptance' });
    fireEvent.click(await screen.findByTestId('acc-gate'));
    fireEvent.change(screen.getByTestId('acc-gate-codes'), { target: { value: 'G3, G4' } });
    await waitFor(() => expect(screen.getByTestId('acc-save')).toBeEnabled());
    fireEvent.click(screen.getByTestId('acc-save'));
    expect(await screen.findByTestId('acc-dialog')).toBeInTheDocument();
  });

  it('the contractor report has no first-time pass column while the switch is off', async () => {
    await signIn('pm');
    renderApp(<ContractorPerformance />);
    expect(await screen.findByTestId('perf-Delta Build')).toBeInTheDocument();
    expect(screen.queryByTestId('perf-first-pass-Delta Build')).toBeNull();
  });

  it('the contractor report shows the first-time pass rate when the server sends it', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/reports/contractor-performance`, () => HttpResponse.json({
      as_of: '2026-12-01T00:00:00Z', thresholds: { min_sample: 3 },
      items: [{ party_id: 'p1', name: 'Alpha Co', type: 'cw_contractor', delay_days: 0, issues_total: 0, issues_open: 0,
        snags: { total: 0, open: 0, overdue: 0, overdue_pct: null, overdue_level: 'insufficient', returned: 0, returned_pct: null, returned_level: 'insufficient' },
        quality: { total: 0, failed: 0, fail_pct: null, fail_level: 'insufficient' }, orders: { total: 0, open: 0 },
        contract: { active: 0, end_date: null, days_left: null, level: 'insufficient' },
        acceptance: { total: 10, passed: 7, first_pass_pct: 70, first_pass_level: 'red' }, level: 'red' }],
    })));
    renderApp(<ContractorPerformance />);
    const cell = await screen.findByTestId('perf-first-pass-Alpha Co');
    expect(cell).toHaveTextContent('70%');
    expect(cell).toHaveTextContent('7 / 10');
  });
});
