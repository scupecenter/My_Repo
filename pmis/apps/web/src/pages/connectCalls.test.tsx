import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { CallPage } from './CallPage';
import { CallsSettings } from './settings/CallsSettings';

// Calls (0.15.8064, migration 8064): voice, video and group calls in Connect over LiveKit. The mock module is OFF by
// default; a test turns it on through the real mock door. livekit-client is stubbed: the jsdom build has no WebRTC.
vi.mock('livekit-client', () => {
  class Room {
    listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
    localParticipant = { setMicrophoneEnabled: async () => undefined, setCameraEnabled: async () => undefined };
    on(ev: string, fn: (...a: unknown[]) => void) { this.listeners[ev] = [...(this.listeners[ev] ?? []), fn]; }
    off() { /* no-op */ }
    removeAllListeners() { /* no-op */ }
    async connect() { /* the stub joins nothing */ }
    disconnect() { /* no-op */ }
  }
  return { Room, RoomEvent: { TrackSubscribed: 'sub', TrackUnsubscribed: 'unsub', Disconnected: 'bye' }, Track: { Kind: { Video: 'video', Audio: 'audio' } } };
});

const T1 = '97000000-0000-4000-8000-000000000001'; // Demo User 03 (1103) -> Demo User 02 (1102)
const callsOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up');
  const put = await fetch(`${API_BASE}/settings/calls-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns calls on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const at = (route: string) => renderApp(
  <Routes>
    <Route path="/connect/chat/:threadId" element={<Messages />} />
    <Route path="/connect/calls/:callId" element={<CallPage />} />
  </Routes>, { route });
const settingsAt = () => renderApp(<Routes><Route path="/admin/settings/connect/calls" element={<CallsSettings />} /></Routes>, { route: '/admin/settings/connect/calls' });

describe('connect calls (8064)', () => {
  it('hides the call button while the module is off', async () => {
    await signIn('reviewer');
    at(`/connect/chat/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.queryByTestId('thread-call')).toBeNull();
  });

  it('starts a call from the thread header and lands on the call page', async () => {
    await signIn('pm');
    await callsOn();
    // the server configuration, set through its own mock door
    await api.post('/__mock/step-up');
    const cfg = await fetch(`${API_BASE}/settings/calls-config`, {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
      body: JSON.stringify({ reason: 'The test configures the call server', url: 'wss://calls.example.test', api_key: 'test-key', secret: 'test-secret' }),
    });
    expect(cfg.status).toBe(200);
    await signIn('reviewer');
    const u = userEvent.setup();
    at(`/connect/chat/${T1}`);
    await u.click(await screen.findByTestId('thread-call'));
    expect(await screen.findByTestId('page-call')).toBeInTheDocument();
    expect(await screen.findByTestId('call-live')).toHaveTextContent('Live');
    expect(screen.getByTestId('call-mic')).toBeInTheDocument();
    expect(screen.getByTestId('call-cam')).toBeInTheDocument();
  });

  it('joins the live call instead of starting a second one', async () => {
    await signIn('pm');
    await callsOn();
    await signIn('reviewer');
    const started = await api.post<{ id: string }>('/calls', { body: { kind: 'direct', ref_id: T1 } });
    at(`/connect/chat/${T1}`);
    const btn = await screen.findByTestId('thread-call');
    expect(btn.textContent).toContain('Join');
    expect(await screen.findByTestId('thread-call-live')).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(btn);
    // lands on the live call, not a new one
    expect((await screen.findByTestId('page-call')).ownerDocument.location.pathname).toContain(started.id);
  });

  it('the settings page shows the switches, saves them with a reason and edits the server', async () => {
    await signIn('pm');
    settingsAt();
    const u = userEvent.setup();
    const page = await screen.findByTestId('page-calls-settings');
    expect(within(page).getByTestId('callset-enabled')).not.toBeChecked();
    expect(within(page).getByTestId('callset-config-state').textContent).toContain('Not configured');
    await u.click(within(page).getByTestId('callset-enabled'));
    await u.click(within(page).getByTestId('callset-save'));
    const dialog = await screen.findByTestId('callset-dialog');
    await u.type(within(dialog).getByTestId('callset-dialog-reason'), 'The test switches calls on');
    await u.click(within(dialog).getByTestId('callset-dialog-submit'));
    expect(await within(page).findByTestId('callset-enabled')).toBeChecked();
    await u.click(within(page).getByTestId('callset-config-open'));
    const cfgDialog = await screen.findByTestId('callset-config-dialog');
    await u.type(within(cfgDialog).getByTestId('callset-url'), 'wss://calls.example.test');
    await u.type(within(cfgDialog).getByTestId('callset-apikey'), 'test-key');
    await u.type(within(cfgDialog).getByTestId('callset-secret'), 'test-secret');
    await u.type(within(cfgDialog).getByTestId('callset-config-dialog-reason'), 'The test configures the server');
    await u.click(within(cfgDialog).getByTestId('callset-config-dialog-submit'));
    expect((await within(page).findByTestId('callset-config-state')).textContent).toContain('wss://calls.example.test');
    expect(within(page).getByTestId('callset-config-state').textContent).toContain('secret is stored');
  });
});
