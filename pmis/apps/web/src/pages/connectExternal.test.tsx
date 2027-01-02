import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { O } from '@/mocks/orgState';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectExternalAccept } from './ConnectExternalAccept';
import { ConnectExternalSettings } from './settings/ConnectExternalSettings';

// External channels (8078, contract 0.15.9879; design docs/spec/connect-external-channel.md). The mock module is OFF by
// default; a test turns it on through the settings door (channels ride the M2 door). The creation toggle opens an
// external channel (the globe and the banner mark it), the members tab invites a guest by email, and the mailed link
// lands on the public accept page.
const extSet = async (value: Record<string, unknown>) => {
  await api.post('/__mock/step-up');
  const cur = await (await fetch(`${API_BASE}/settings/connect-external-channels`, { credentials: 'include' })).json() as { version: number };
  const put = await fetch(`${API_BASE}/settings/connect-external-channels`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': String(cur.version) },
    body: JSON.stringify({ reason: 'The test sets the external module', value }),
  });
  expect(put.status).toBe(200);
};
const on = async () => {
  await api.post('/__mock/step-up');
  const putCh = await fetch(`${API_BASE}/settings/channels-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns channels on', value: { enabled: true } }),
  });
  expect(putCh.status).toBe(200);
  server.use(http.get(`${API_BASE}/messages/channels/features`, () =>
    HttpResponse.json({ enabled: true, max_members: 50, member_add: 'creator_admin', allow_rename: true, allow_archive: true, version: 2, can_edit: true, updated_at: null, updated_by: null })));
  await extSet({ enabled: true });
  server.use(http.get(`${API_BASE}/messages/external/features`, () =>
    HttpResponse.json({ enabled: true, allowed_inviter_roles: ['channel_admin'], guest_session_days: 30, email_bridge: true, digest_frequency: 'hourly', max_guests_per_channel: 50 })));
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });

const pick = async (u: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, emp: string) => {
  await u.type(within(dialog).getByTestId('new-channel-picker-search'), 'Demo User');
  await u.click(await within(dialog).findByTestId(`new-channel-picker-opt-${emp}`));
};
const createExternal = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(await screen.findByTestId('messages-new-channel'));
  const dialog = await screen.findByTestId('new-channel');
  await u.click(within(dialog).getByTestId('new-channel-external'));
  await pick(u, dialog, '1102');
  await pick(u, dialog, '1103');
  await u.type(within(dialog).getByTestId('new-channel-subject'), 'Partner coordination');
  await u.type(within(dialog).getByTestId('new-channel-body'), 'First post');
  await u.click(within(dialog).getByTestId('new-channel-submit'));
};

describe('connect external channels (8078)', () => {
  it('off by default: no creation toggle, the settings page shows the closed door', async () => {
    await signIn('pm');
    await on();
    await extSet({ enabled: false });
    server.use(http.get(`${API_BASE}/messages/external/features`, () =>
      HttpResponse.json({ enabled: false, allowed_inviter_roles: ['channel_admin'], guest_session_days: 30, email_bridge: true, digest_frequency: 'hourly', max_guests_per_channel: 50 })));
    const u = userEvent.setup();
    at();
    await u.click(await screen.findByTestId('messages-new-channel'));
    const dialog = await screen.findByTestId('new-channel');
    expect(within(dialog).queryByTestId('new-channel-external')).toBeNull();
    await u.keyboard('{Escape}');
    renderApp(<Routes><Route path="/settings" element={<ConnectExternalSettings />} /></Routes>, { route: '/settings' });
    const page = await screen.findByTestId('page-connect-external-settings');
    expect(within(page).getByTestId('ext-set-enabled')).not.toBeChecked();
  });

  it('the settings door: turn it on with a reason; the features read opens', async () => {
    await signIn('pm');
    await extSet({ enabled: false });
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/settings" element={<ConnectExternalSettings />} /></Routes>, { route: '/settings' });
    const page = await screen.findByTestId('page-connect-external-settings');
    await u.click(within(page).getByTestId('ext-set-enabled'));
    await pickSelect(u, within(page).getByTestId('ext-set-digest'), 'daily');
    await u.click(within(page).getByTestId('ext-set-save'));
    const dialog = await screen.findByTestId('ext-set-dialog');
    await u.type(within(dialog).getByTestId('ext-set-dialog-reason'), 'Turning it on for the test');
    await u.click(within(dialog).getByTestId('ext-set-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ext-set-dialog')).toBeNull());
    const r = await fetch(`${API_BASE}/messages/external/features`, { credentials: 'include' });
    expect((await r.json()).digest_frequency).toBe('daily');
  });

  it('creates an external channel: the globe and the banner mark it; the members tab invites and revokes', async () => {
    await signIn('pm');
    await on();
    const u = userEvent.setup();
    at();
    await createExternal(u);
    await screen.findByTestId('channel-external');
    expect(screen.getByTestId('channel-external-note')).toBeInTheDocument();
    await u.click(screen.getByTestId('channel-members'));
    const panel = await screen.findByTestId('external-guests');
    expect(within(panel).getByTestId('external-guests-empty')).toBeInTheDocument();
    await u.type(within(panel).getByTestId('external-invite-email'), 'partner@outside.example');
    await u.click(within(panel).getByTestId('external-invite-submit'));
    const invites = await screen.findByTestId('external-invites');
    expect(invites.textContent).toContain('partner@outside.example');
    const revokeBtn = invites.querySelector('[data-testid^="external-invite-revoke-"]') as HTMLElement;
    await u.click(revokeBtn);
    await waitFor(() => expect(screen.queryByTestId('external-invites')).toBeNull());
  });

  it('the mailed link lands on the public accept page; a used link answers invalid', async () => {
    await signIn('pm');
    await on();
    const u = userEvent.setup();
    at();
    await createExternal(u);
    await screen.findByTestId('channel-external');
    const threadId = O().threads.find((t) => t.is_external === true)!.id; // MemoryRouter: the URL never reflects the nav
    const { id: token } = await api.post<{ id: string }>(`/messages/threads/${threadId}/external/invites`, { body: { email: 'guest@outside.example' } });
    renderApp(<Routes><Route path="/connect/accept/:token" element={<ConnectExternalAccept />} /></Routes>, { route: `/connect/accept/${token}` });
    const form = await screen.findByTestId('ext-accept-form');
    await u.type(within(form).getByTestId('ext-accept-name'), 'Outside Partner');
    await u.type(within(form).getByTestId('ext-accept-password'), 'Violet-Harbor-Lantern-77');
    await u.type(within(form).getByTestId('ext-accept-again'), 'Violet-Harbor-Lantern-77');
    await u.click(within(form).getByTestId('ext-accept-submit'));
    await screen.findByTestId('ext-accept-done');
    renderApp(<Routes><Route path="/connect/accept/:token" element={<ConnectExternalAccept />} /></Routes>, { route: `/connect/accept/${token}` });
    const usedForm = await screen.findByTestId('ext-accept-form'); // the page shows the form; the 400 only answers a submit
    await u.type(within(usedForm).getByTestId('ext-accept-name'), 'Outside Partner');
    await u.type(within(usedForm).getByTestId('ext-accept-password'), 'Violet-Harbor-Lantern-77');
    await u.type(within(usedForm).getByTestId('ext-accept-again'), 'Violet-Harbor-Lantern-77');
    await u.click(within(usedForm).getByTestId('ext-accept-submit'));
    await screen.findByTestId('ext-accept-invalid');
  });
});
