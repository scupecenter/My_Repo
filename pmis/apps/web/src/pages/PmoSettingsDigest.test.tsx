import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { PmoSettingsDigest } from './PmoSettingsDigest';

/** C2-6: the weekly summary of PMO settings changes for the portfolio board (Dashboard > PMO settings digest). */
const DIGEST = {
  week: '2026-12-07', from: '2026-12-07T00:00:00Z', to: '2026-12-13T23:59:59Z', empty: false, truncated: false, change_count: 1,
  groups: [{ setting: 'pmo.settings_digest', count: 1, changes: [{ id: 901, at: '2026-12-08T10:00:00Z', actor: { id: '00000000-0000-4000-8000-000000000002', display_name: 'Sara Editor', employee_id: '1002' }, action: 'settings_update', setting: 'pmo.settings_digest', reason: 'Board decision', before: { enabled: false }, after: { enabled: true }, link: '/admin/settings/all#setting:pmo.settings_digest' }] }],
};
const SETTINGS = { version: 1, enabled: false, day: 1, time: '09:00', channel: 'in_app', recipients: [], unsubscribed: [] };
const page = () => renderApp(<Routes><Route path="/dashboard/pmo-settings-digest" element={<PmoSettingsDigest />} /></Routes>, { route: '/dashboard/pmo-settings-digest' });

describe('Weekly PMO settings digest (C2-6)', () => {
  it('groups the week PMO changes by setting, with the actor, the reason and the deep link', async () => {
    server.use(
      http.get(`${API_BASE}/pmo/settings-digest`, () => HttpResponse.json(DIGEST)),
      http.get(`${API_BASE}/pmo/settings-digest/settings`, () => HttpResponse.json(SETTINGS)),
    );
    await signIn('pm');
    page();
    expect(await screen.findByTestId('pmo-group-pmo.settings_digest')).toHaveTextContent('Board decision');
    expect(screen.getByTestId('pmo-change-901')).toHaveTextContent('Sara Editor');
    expect(screen.getByTestId('pmo-change-901')).toHaveTextContent('~ enabled: false -> true');
    expect(screen.getByTestId('pmo-change-901').querySelector('a')).toHaveAttribute('href', '/admin/settings/all#setting:pmo.settings_digest');
  });

  it('sends the digest to the board with a reason, and says so when the week is empty', async () => {
    let sentBody: unknown = null;
    server.use(
      http.get(`${API_BASE}/pmo/settings-digest`, () => HttpResponse.json(DIGEST)),
      http.get(`${API_BASE}/pmo/settings-digest/settings`, () => HttpResponse.json(SETTINGS)),
      http.post(`${API_BASE}/pmo/settings-digest/deliveries`, async ({ request }) => {
        sentBody = await request.json();
        return HttpResponse.json({ week: '2026-12-07', sent: true, skipped: null, change_count: 1, groups: 1, recipients: ['00000000-0000-4000-8000-000000000002'], channel: 'in_app' });
      }),
    );
    await signIn('pm');
    page();
    await userEvent.setup().click(await screen.findByTestId('pmo-send'));
    expect(await screen.findByTestId('pmo-send-dialog')).toBeInTheDocument();
    await userEvent.setup().type(screen.getByTestId('pmo-send-dialog-reason'), 'Weekly board summary');
    await userEvent.setup().click(screen.getByTestId('pmo-send-dialog-submit'));
    await waitFor(() => expect(sentBody).toMatchObject({ reason: 'Weekly board summary' }));
    expect(await screen.findByTestId('pmo-send-notice')).toBeInTheDocument();
  });

  it('says so when the week has no PMO change, and disables the send', async () => {
    server.use(
      http.get(`${API_BASE}/pmo/settings-digest`, () => HttpResponse.json({ ...DIGEST, empty: true, change_count: 0, groups: [] })),
      http.get(`${API_BASE}/pmo/settings-digest/settings`, () => HttpResponse.json(SETTINGS)),
    );
    await signIn('pm');
    page();
    expect(await screen.findByTestId('pmo-empty')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-send')).toBeDisabled();
  });
});
