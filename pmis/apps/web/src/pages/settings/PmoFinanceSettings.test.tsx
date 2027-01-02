import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PMO-07 (0.15.9613, migration 9613): the PMO finance settings screen. */
const T = 30_000;
const REF = '11111111-1111-4111-8111-111111111111';
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/finance-hub' });
const budgetLine = (cost_class: string | null) => ({
  available: true, currency: 'LYD',
  lines: [{ scope: 'site', ref: REF, label: 'S1 Test site', note: null, planned: 1000, actual: 0, paid: 0, open: 0, variance: 1000, used_pct: 0, invoices: 0, over: false, progress_pct: null, ev: null, cpi: null, eac: null, vac: null, cost_class }],
  totals: { site: { planned: 1000, actual: 0, paid: 0 }, party: { planned: 0, actual: 0, paid: 0 } },
  cost_class_totals: { capex: 0, opex: 0, unclassified: 1000 },
});

describe('PMO finance (Settings > Screens > Finance hub)', () => {
  it('shows the finance sections with empty funding, rates and ledger', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/finance-hub/budget`, () => HttpResponse.json(budgetLine(null))));
    open();
    await screen.findByTestId('pmf-funding-empty');
    expect(screen.getByTestId('pmf-fx-empty')).toBeInTheDocument();
    expect(screen.getByTestId('pmf-ledger-empty')).toBeInTheDocument();
    expect(screen.getByTestId('pmf-save')).toBeDisabled();
  }, T);

  it('adds a funding source with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    server.use(http.get(`${API_BASE}/finance-hub/budget`, () => HttpResponse.json(budgetLine(null))));
    open();
    await screen.findByTestId('pmf-funding-empty');
    await u.type(screen.getByTestId('pmf-add-name'), 'Grant Test');
    await u.type(screen.getByTestId('pmf-add-committed'), '5000');
    await u.click(screen.getByTestId('pmf-add-funding'));
    await u.type(await screen.findByTestId('pmf-dialog-reason'), 'Record the test grant');
    await u.click(screen.getByTestId('pmf-dialog-submit'));
    await waitFor(() => expect(screen.getByText('Grant Test')).toBeInTheDocument());
  }, T);

  it('sets the cost class of a budget line with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    server.use(http.get(`${API_BASE}/finance-hub/budget`, () => HttpResponse.json(budgetLine(null))));
    open();
    const sel = await screen.findByTestId(`pmf-class-site-${REF}`) as HTMLSelectElement;
    await pickSelect(u, sel, 'capex');
    await u.type(await screen.findByTestId('pmf-dialog-reason'), 'Capital works');
    await u.click(screen.getByTestId('pmf-dialog-submit'));
    await waitFor(() => expect((screen.getByTestId(`pmf-class-site-${REF}`) as HTMLSelectElement).value).toBe('capex'));
  }, T);
});
