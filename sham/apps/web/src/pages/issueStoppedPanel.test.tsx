import { screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** Contract 0.15.4991: the derived stopped rows (late or blocked task, uplink site not On-Air) show on the Issues register, read only, one line per site. */
const issues = () => renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/issues' });
const rows = (items: unknown[], uplink: number) => server.use(http.get(`${API_BASE}/issues/stopped-rows`, () => HttpResponse.json({ items, counts: { total: items.length, not_classified: 0, uplink_not_ready: uplink } })));

describe('stopped sites on the Issues register', () => {
  it('lists one line per site with its cause, and marks the uplink cause', async () => {
    await signIn('pm');
    rows([
      { site_id: '11111111-1111-4111-8111-111111111111', site_code: 'TR101', task_id: null, task_code: null, state: 'uplink_not_ready', why: 'uplink_not_ready', category: 'Telecom', blocker_reason: 'Uplink Site Not Ready', not_classified: false, uplink_not_ready: true, uplink_site_code: 'TR100' },
      { site_id: '22222222-2222-4222-8222-222222222222', site_code: 'TR102', task_id: null, task_code: 'A3', state: 'rejected', why: 'rejected', category: 'Acquisition', blocker_reason: null, not_classified: false, uplink_not_ready: false },
    ], 1);
    issues();
    const panel = await screen.findByTestId('issue-stopped');
    expect(within(panel).getByTestId('issue-stopped-uplink-count')).toBeInTheDocument();
    expect(within(panel).getByTestId('issue-stopped-TR101')).toHaveTextContent('Telecom');
    expect(within(panel).getByTestId('issue-stopped-uplink-TR101')).toHaveTextContent('TR100');
    expect(within(panel).getByTestId('issue-stopped-TR102')).toHaveTextContent('A3');
    expect(screen.queryByTestId('issue-stopped-uplink-TR102')).not.toBeInTheDocument();
  }, 30_000);

  it('shows nothing when no site is stopped', async () => {
    await signIn('pm');
    rows([], 0);
    issues();
    await screen.findByTestId('reg-new').catch(() => null);
    expect(screen.queryByTestId('issue-stopped')).not.toBeInTheDocument();
  }, 30_000);
});
