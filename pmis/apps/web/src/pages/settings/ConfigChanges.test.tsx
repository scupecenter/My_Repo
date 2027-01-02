import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Configuration changes (N-095): the audit rows of the settings with a before and after diff. Read only. */
const ROW = { id: 501, at: '2026-11-28T10:00:00Z', actor: { id: '00000000-0000-4000-8000-000000000001', display_name: 'Amal Admin', employee_id: '1001' }, action: 'ops_limits_update', entity_type: 'setting', entity_id: 'ops.limits',
  before: { 'session.idle_hours': 8 }, after: { 'session.idle_hours': 4, 'export.max_rows': 5000 }, reason: 'Shorter sessions' };
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/changes' });

describe('Settings > Data > Configuration changes', () => {
  it('shows who, when and why, and one diff line per changed field', async () => {
    server.use(http.get(`${API_BASE}/audit-log`, () => HttpResponse.json({ items: [ROW], page: { next_cursor: null } })));
    await signIn('pm');
    page();
    expect(await screen.findByTestId('cc-row-501')).toHaveTextContent('ops.limits');
    expect(screen.getByTestId('cc-reason-501')).toHaveTextContent('Shorter sessions');
    const d = screen.getByTestId('cc-diff-501');
    expect(d).toHaveTextContent('~ session.idle_hours: 8 -> 4');
    expect(d).toHaveTextContent('+ export.max_rows: 5000');
  });

  it('says so when there is no setting change, and offers a key filter', async () => {
    server.use(http.get(`${API_BASE}/audit-log`, () => HttpResponse.json({ items: [], page: { next_cursor: null } })));
    await signIn('pm');
    page();
    expect(await screen.findByTestId('cc-empty')).toBeInTheDocument();
    await userEvent.setup().type(screen.getByTestId('cc-key'), 'ops.limits');
    expect(screen.getByTestId('cc-key')).toHaveValue('ops.limits');
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-changes')).toBeInTheDocument();
  });
});
