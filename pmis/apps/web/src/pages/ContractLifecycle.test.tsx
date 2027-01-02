import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ContractLifecycle } from './ContractLifecycle';

const Routed = () => (<Routes><Route path="/contract-lifecycle" element={<ContractLifecycle />} /></Routes>);

const summary = {
  by_state: { draft: 0, awarded: 0, active: 1, suspended: 0, expired: 0, renewal_pending: 0, closed: 1, terminated: 0 },
  totals: [{ currency: 'LYD', total_value: 1250, n: 1 }],
  expiring: 1, expired: 0, renewal_due: 1, total: 2, pmo_type: null,
};
const list = {
  items: [{
    id: 'c1', contract_ref: 'CL-1', title_en: 'Tower supply', title_ar: null, project_label: 'P1',
    site_id: null, site_code: null, site_name: null, contractor_record_id: null, contractor_name: 'Acme',
    contract_value: 1250, currency: 'LYD', advance_amount: 100, start_date: '2026-01-01', end_date: '2026-12-31',
    state: 'active', version: 3, current_amendment_no: 1, renewal_due_date: '2026-12-31', auto_renewal: false,
    days_to_expiry: 10, days_to_renewal: 10, created_at: '2026-01-01', updated_at: '2026-02-01',
    contract_role: 'delivery', cost_class: 'capex', retention_pct: 10, fac_ref: null, fac_date: null,
    bond_kind: 'performance', bond_amount: 125, bond_expiry_date: null, bond_released_date: null,
    final_account_amount: null, final_account_date: null, om_contract_id: null,
  }],
  total: 1,
};
const detail = {
  ...list.items[0],
  signed_date: null, award_date: '2026-01-05', renewal_notice_days: null, renewal_terms: null,
  closed_at: null, closure_reason: null,
  contractor: { record_id: 'r1', name: 'Acme', team_name: 'Team A', contract_ref: 'C-9' },
  site: null, advance: { record_id: 'a1', open_balance: 40 },
  amendments: [{ id: 'a1', contract_id: 'c1', amendment_no: 1, amendment_type: 'value', title: 'Extra scope', value_delta: 250, new_end_date: '2026-12-31', status: 'applied', effective_date: null, reason: null, created_at: '2026-02-01', updated_at: '2026-02-01' }],
  events: [{ id: 'e1', event_type: 'activated', actor_id: null, detail: {}, created_at: '2026-01-06' }],
};

const useMocks = () => {
  server.use(http.get(`${API_BASE}/contract-lifecycle/summary`, () => HttpResponse.json(summary)));
  server.use(http.get(`${API_BASE}/contract-lifecycle/expiry`, () => HttpResponse.json({ items: [{ contract_id: 'c1', contract_ref: 'CL-1', title_en: 'Tower supply', site_id: null, contractor_record_id: null, state: 'active', end_date: '2026-12-31', renewal_due_date: '2026-12-31', contract_value: 1250, currency: 'LYD', days_to_expiry: 10, days_to_renewal: 10, level: 'critical', renewal_level: 'critical' }] })));
  server.use(http.get(`${API_BASE}/contract-lifecycle`, () => HttpResponse.json(list)));
  server.use(http.get(`${API_BASE}/contract-lifecycle/c1`, () => HttpResponse.json(detail)));
};

describe('Contract lifecycle page', () => {
  it('shows the summary, the critical expiry alert and the contract row', async () => {
    await signIn('pm');
    useMocks();
    renderApp(<Routed />, { route: '/contract-lifecycle' });
    expect(await screen.findByTestId('cl-summary')).toBeInTheDocument();
    expect(await screen.findByTestId('esg-off')).toBeInTheDocument();
    expect(screen.getByTestId('cl-alert-CL-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('cl-open-CL-1')).toBeInTheDocument());
    expect(screen.getByTestId('cl-open-CL-1')).toHaveTextContent('CL-1');
  });

  it('shows the disabled notice and asks for nothing while the setting is off', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({
      sections: { contract_lifecycle: { enabled: false } }, version: 1,
    })));
    renderApp(<Routed />, { route: '/contract-lifecycle' });
    expect(await screen.findByTestId('cl-disabled')).toBeInTheDocument();
    expect(screen.queryByTestId('cl-new')).not.toBeInTheDocument();
    expect(screen.queryByTestId('cl-summary')).not.toBeInTheDocument();
  });

  it('opens the detail with the contractor, the amendment and the lifecycle actions', async () => {
    await signIn('pm');
    useMocks();
    renderApp(<Routed />, { route: '/contract-lifecycle' });
    await screen.findByTestId('cl-open-CL-1');
    screen.getByTestId('cl-open-CL-1').click();
    expect(await screen.findByTestId('cl-detail')).toBeInTheDocument();
    expect(await screen.findByTestId('cl-amend-1')).toHaveTextContent('Extra scope');
    expect(screen.getByTestId('cl-move-suspended')).toBeInTheDocument();
    expect(screen.getByTestId('cl-start-renewal')).toBeInTheDocument();
    expect(screen.getByTestId('cl-move-closed')).toBeInTheDocument();
  });
});
