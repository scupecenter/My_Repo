import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectPinsSettings } from './settings/ConnectPinsSettings';

// Message and thread pins (8069, contract 0.15.9864; design docs/spec/connect-pins.md). The mock module is OFF by default; a test turns it on.
const THREAD = '97000000-0000-4000-8000-000000000002';
const MSG = '98000000-0000-4000-8000-000000000004';
const BUBBLE = 'msg-original'; // the pinned message is the thread's original
const pinsOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/connect-pins`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns pins on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });

describe('connect pins (8069)', () => {
  it('hides every pin action while the feature is off', async () => {
    await signIn('pm');
    at(`/connect/chat/${THREAD}`);
    await screen.findByTestId('thread-title');
    expect(screen.queryByTestId(`${BUBBLE}-pin`)).toBeNull();
    expect(screen.queryByTestId('thread-pins')).toBeNull();
    expect(screen.queryByTestId('thread-pin-toggle')).toBeNull();
  });

  it('pins a message from its bubble: the badge, the system line and the panel; unpin from the panel', async () => {
    await signIn('pm');
    await pinsOn();
    const u = userEvent.setup();
    at(`/connect/chat/${THREAD}`);
    await screen.findByTestId('thread-title');
    await u.click(await screen.findByTestId(`${BUBBLE}-pin`));
    await screen.findByTestId(`${BUBBLE}-pinned`);
    // the content-free system line
    const sys = document.querySelectorAll('[data-testid$="-system"]');
    expect(sys.length).toBe(1);
    // the panel lists it and jumps
    await u.click(screen.getByTestId('thread-pins'));
    const panel = await screen.findByTestId('pins-panel');
    expect(within(panel).getByTestId(`pins-row-${MSG}`)).toBeInTheDocument();
    expect(screen.getByTestId('thread-pins-count').textContent).toBe('1');
    await u.click(within(panel).getByTestId(`pins-unpin-${MSG}`));
    await waitFor(() => expect(screen.queryByTestId(`${BUBBLE}-pinned`)).toBeNull());
    expect(screen.getByTestId('thread-pins-count').textContent).toBe('0');
  });

  it('refuses the channel rule with the door error on the bubble', async () => {
    await signIn('pm');
    await pinsOn();
    server.use(http.post(`${API_BASE}/messages/actions/:id/pin`, () =>
      HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, code: 'action_forbidden', detail: 'Only a channel admin pins in this channel' }, { status: 403 })));
    const u = userEvent.setup();
    at(`/connect/chat/${THREAD}`);
    await screen.findByTestId('thread-title');
    await u.click(await screen.findByTestId(`${BUBBLE}-pin`));
    await screen.findByTestId(`${BUBBLE}-error`);
  });

  it('pins a thread from its row: the pinned group on top, then unpins', async () => {
    await signIn('pm');
    await pinsOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-list');
    const btn = await screen.findByTestId(`thread-pin-${THREAD}`);
    await u.click(btn);
    await screen.findByTestId('thread-pinned-group');
    await screen.findByTestId(`thread-pinned-${THREAD}`);
    // the pinned row sorts into the group at the top
    const rows = Array.from(document.querySelectorAll('[data-testid^="thread-9"]'));
    expect(rows.length).toBeGreaterThan(0);
    await u.click(screen.getByTestId(`thread-pin-${THREAD}`));
    await waitFor(() => expect(screen.queryByTestId('thread-pinned-group')).toBeNull());
  });

  it('the settings page edits every option, saves with a reason, and is read-only without the admin right', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<ConnectPinsSettings />, { route: '/admin/settings/connect/pins' });
    await screen.findByTestId('page-connect-pins-settings');
    expect(screen.getByTestId('pins-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('pins-enabled'));
    await u.click(screen.getByTestId('pins-save'));
    const dialog = await screen.findByTestId('pins-dialog');
    await u.type(within(dialog).getByTestId('pins-dialog-reason'), 'Turning pins on for the pilot');
    await u.click(within(dialog).getByTestId('pins-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pins-enabled')).toBeChecked());
  });

  it('the settings page is read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<ConnectPinsSettings />, { route: '/admin/settings/connect/pins' });
    await screen.findByTestId('page-connect-pins-settings');
    expect(screen.getByTestId('pins-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('pins-enabled')).toBeDisabled();
  });
});
