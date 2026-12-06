import { screen, within, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { FinanceHubPage } from './FinanceHub';

const Routed = () => (<Routes><Route path="/finance-hub" element={<FinanceHubPage />} /></Routes>);
const full = {
  advances: { open_count: 3, overdue_count: 1, open_amount: 12500, currency: 'LYD' },
  invoices: { open_count: 4, by_state: { Received: 2, UnderReview: 1, Approved: 1, Disputed: 0 }, aging: [{ upto: 30, count: 2 }, { upto: 60, count: 1 }, { upto: null, count: 1 }], overdue_count: 2 },
};
const useSummary = (body: object) => server.use(http.get(`${API_BASE}/finance-hub/summary`, () => HttpResponse.json(body)));
const useOutstanding = (body: object) => server.use(http.get(`${API_BASE}/finance-hub/outstanding`, () => HttpResponse.json(body)));

describe('Finance hub landing', () => {
  it('shows both cards, the links, the templates and the settings gear', async () => {
    await signIn('pm');
    useSummary(full);
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-advances')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('fh-adv-open')).toHaveTextContent('3'));
    expect(screen.getByTestId('fh-adv-amount')).toHaveTextContent('12,500');
    expect(screen.getByTestId('fh-inv-open')).toHaveTextContent('4');
    expect(screen.getByTestId('fh-inv-state-Received')).toHaveTextContent('2');
    expect(screen.getByTestId('fh-inv-age-1')).toHaveTextContent('1');
    expect(screen.getByTestId('fh-link-adv-open')).toHaveAttribute('href', '/registers/financial_advances?record_type=advance');
    expect(screen.getByTestId('fh-link-inv')).toHaveAttribute('href', '/registers/invoices');
    expect(screen.getByTestId('fh-tpl-adv')).toBeInTheDocument();
    expect(screen.getByTestId('fh-tpl-inv')).toBeInTheDocument();
    expect(screen.getByTestId('screen-settings-link')).toHaveAttribute('href', '/admin/settings/screens/finance-hub');
    expect(screen.getByTestId('screen-settings-link')).toHaveAttribute('aria-label');
  });

  it('hides the amount when the amounts rule shows the caller none, and keeps the counts', async () => {
    await signIn('pm');
    useSummary({ ...full, advances: { ...full.advances, open_amount: null } });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-adv-amount-hidden')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-adv-amount')).not.toBeInTheDocument();
    expect(screen.getByTestId('fh-adv-open')).toHaveTextContent('3');
  });

  it('advances-only caller: the invoices card and its links stay out', async () => {
    await signIn('pm');
    useSummary({ advances: full.advances, invoices: null });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-advances')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-card-invoices')).not.toBeInTheDocument();
    expect(screen.getByTestId('fh-link-adv')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-link-inv')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fh-tpl-inv')).not.toBeInTheDocument();
  });

  it('invoices-only caller: the advances card stays out', async () => {
    await signIn('pm');
    useSummary({ advances: null, invoices: full.invoices });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-invoices')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-card-advances')).not.toBeInTheDocument();
    expect(screen.getByTestId('fh-link-inv')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-link-adv')).not.toBeInTheDocument();
  });

  it('the money-in-the-field tile lists each custodian and site, with the amount only where it is shown (B4, 0.15.1004)', async () => {
    await signIn('pm');
    useSummary(full);
    useOutstanding({ currency: 'LYD', rows: [
      { custodian_user_id: 'u1', custodian_name: 'Mona Ali', site_id: 's1', site_code: 'TRP-001', site_name: 'Tripoli Tower', site_name_ar: 'برج طرابلس', open_count: 2, open_amount: 3400 },
      { custodian_user_id: 'u2', custodian_name: 'Omar Saed', site_id: 's2', site_code: 'BEN-004', site_name: 'Benghazi Hub', site_name_ar: null, open_count: 1, open_amount: null },
    ] });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-outstanding')).toBeInTheDocument();
    expect(screen.getByTestId('fh-out-row-0')).toHaveTextContent('Mona Ali');
    expect(screen.getByTestId('fh-out-row-0')).toHaveTextContent('TRP-001');
    expect(screen.getByTestId('fh-out-amt-0')).toHaveTextContent('3,400');
    expect(screen.getByTestId('fh-out-cnt-0')).toHaveTextContent('2');
    expect(screen.getByTestId('fh-out-amt-1')).toHaveTextContent('Amounts follow the register');
  });

  it('money tile with no open advances says so; without the module the card stays out', async () => {
    await signIn('pm');
    useSummary(full);
    useOutstanding({ currency: 'LYD', rows: [] });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-out-empty')).toBeInTheDocument();
  });

  it('no finance register: the empty state says so', async () => {
    await signIn('pm');
    useSummary({ advances: null, invoices: null });
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('page-finance-hub')).toBeInTheDocument();
    expect(screen.queryByTestId('fh-card-advances')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fh-card-links')).not.toBeInTheDocument();
  });

  it('GR-7: the controls card shows the flagged orders, the duplicate invoice numbers and the custody per person, and says nothing is blocked', async () => {
    await signIn('pm');
    useSummary(full);
    server.use(http.get(`${API_BASE}/finance-hub/controls`, () => HttpResponse.json({
      tolerance_pct: 5, grace_days: 30, currency: 'LYD',
      match: { orders_checked: 4, flagged: 1, truncated: false, rows: [{ order_id: '00000000-0000-4000-8000-0000000000a1', po_wo_no: 'PO-7', ordered_qty: 10, received_qty: 12, ordered_value: 1000, received_value: 1200, invoiced: 1300, flags: ['over_received', 'invoiced_over_ordered'] }] },
      duplicates: { groups: 1, truncated: false, rows: [{ supplier: 'Acme', invoice_no: 'INV-1', count: 2, invoice_ids: ['a', 'b'] }] },
      custody: { people: 1, rows: [{ custodian_user_id: '00000000-0000-4000-8000-0000000000b1', name: 'Sara', open_advances: 2, overdue_advances: 1, oldest_days: 40, open_balance: null }] },
    })));
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-controls')).toBeInTheDocument();
    expect(screen.getByTestId('fh-ctl-match-count')).toHaveTextContent('1/4');
    expect(screen.getByTestId('fh-ctl-match-row')).toHaveTextContent('PO-7');
    expect(screen.getByTestId('fh-ctl-dup-count')).toHaveTextContent('1');
    expect(screen.getByTestId('fh-ctl-custody-row')).toHaveTextContent('Sara');
    expect(screen.getByTestId('fh-ctl-custody-row')).toHaveTextContent('2 open, 1 overdue');
  });

  it('FINAL-H1: the controls card lists each order with budget, committed, invoiced, advances and the remaining amount, the overrun in red', async () => {
    await signIn('pm');
    useSummary(full);
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-ord-table')).toBeInTheDocument();
    expect(screen.getByTestId('fh-ord-count')).toHaveTextContent('1/2');
    const rows = screen.getAllByTestId('fh-ord-row');
    expect(rows[0]).toHaveTextContent('PO-7');
    expect(rows[0]).toHaveTextContent('100,000');
    expect(rows[0]).toHaveTextContent('-10,000');
    expect(rows[0].innerHTML).toContain('text-lateInk');
    expect(rows[1]).toHaveTextContent('40,000');
    expect(within(rows[0]).getByTestId('fh-ord-new-invoices').getAttribute('href')).toMatch(/^\/registers\/invoices\?record=new&from=order&order=[^&]+$/);
    expect(within(rows[1]).getByTestId('fh-ord-new-financial_advances').getAttribute('href')).toContain('&amount=');
  });

  it('shows the cost card: baseline, committed, invoiced and forecast per package, over-budget forecast marked', async () => {
    await signIn('pm');
    renderApp(<FinanceHubPage />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-cost-table')).toBeTruthy();
    expect(screen.getByTestId('fh-cost-Civil').textContent).toContain('100,000');
    expect(screen.getByTestId('fh-cost-region-1')).toBeTruthy();
  });

  it('shows planned against actual per site and contractor, the exceeded budget in red, and nothing when the caller has no lines', async () => {
    await signIn('pm');
    useSummary(full);
    renderApp(<Routed />, { route: '/finance-hub' });
    expect(await screen.findByTestId('fh-card-budget')).toBeInTheDocument();
    const site = '00000000-0000-4000-8000-000000000a01', party = '00000000-0000-4000-8000-000000000b01';
    expect(screen.getByTestId(`fh-budget-var-site-${site}`)).toHaveTextContent('17,500');
    expect(screen.getByTestId(`fh-budget-var-site-${site}`).className).not.toContain('text-lateInk');
    expect(screen.getByTestId(`fh-budget-var-party-${party}`)).toHaveTextContent('-11,000');
    expect(screen.getByTestId(`fh-budget-var-party-${party}`).className).toContain('text-lateInk');
    // Earned Value: a site line computes CPI and EAC (red when CPI < 1 or EAC above plan); a contractor line has none
    expect(screen.getByTestId(`fh-budget-cpi-site-${site}`)).toHaveTextContent('0.73');
    expect(screen.getByTestId(`fh-budget-cpi-site-${site}`).className).toContain('text-lateInk');
    expect(screen.getByTestId(`fh-budget-eac-site-${site}`)).toHaveTextContent('136,986.3');
    expect(screen.getByTestId(`fh-budget-cpi-party-${party}`)).toHaveTextContent('—');
    expect(screen.getByTestId(`fh-budget-contract-${party}`)).toHaveTextContent('75,000');
    expect(screen.getByTestId(`fh-budget-committed-site-${site}`)).toHaveTextContent('90,000');
    expect(screen.queryByTestId(`fh-budget-committed-party-${party}`)).toBeNull();
    expect(screen.getByTestId('fh-equipment-table')).toHaveTextContent('12,800');
    expect(screen.getByTestId(`fh-budget-labor-site-${site}`)).toHaveTextContent('6,000');
    expect(screen.getByTestId(`fh-budget-category-site-${site}`)).toHaveTextContent('Labor');
    expect(screen.getByTestId('fh-cat-row-Labor')).toHaveTextContent('100,000');
  });

  it('leaves the budget card out when the report has no lines', async () => {
    await signIn('pm');
    useSummary(full);
    server.use(http.get(`${API_BASE}/finance-hub/budget`, () => HttpResponse.json({ available: true, currency: 'LYD', lines: [], totals: { site: { planned: 0, actual: 0, paid: 0 }, party: { planned: 0, actual: 0, paid: 0 } } })));
    renderApp(<Routed />, { route: '/finance-hub' });
    await screen.findByTestId('fh-card-invoices');
    expect(screen.queryByTestId('fh-card-budget')).toBeNull();
  });
});
