import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { CallPage } from './CallPage';
import { CallsSettings } from './settings/RegistryKeyCards';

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
  await api.put('/settings/calls-features', {
    body: { reason: 'The test turns calls on', value: { enabled: true, ...over } }, version: 1,
  });
};
const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname}</output>; };
const at = (route: string) => renderApp(
  <><Where /><Routes>
    <Route path="/connect/chat/:threadId" element={<Messages />} />
    <Route path="/connect/calls/:callId" element={<CallPage />} />
  </Routes></>, { route });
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
    await api.put('/settings/calls-config', {
      body: { reason: 'The test configures the call server', url: 'wss://calls.example.test', api_key: 'test-key', secret: 'test-secret' },
      version: 1,
    });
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
    await screen.findByTestId('page-call');
    expect(screen.getByTestId('where').textContent).toBe(`/connect/calls/${started.id}`);
  });

  it('the settings page shows the switches, saves them with a reason and edits the server', async () => {
    await signIn('pm');
    settingsAt();
    const u = userEvent.setup();
    const page = await screen.findByTestId('page-calls-settings');
    expect(within(page).getByTestId('callset-enabled')).not.toBeChecked();
    // Embedded LiveKit is the default mode: ready with no cloud url/key entered (99990).
    expect(within(page).getByTestId('callset-mode-state')).toBeInTheDocument();
    expect(within(page).getByTestId('callset-embedded-state')).toBeInTheDocument();
    expect(within(page).getByTestId('callset-turn-state')).toHaveTextContent('TURN relay (coturn)');
    expect(within(page).getByTestId('callset-turn-ports')).toHaveTextContent('3478');
    expect(within(page).getByTestId('callset-turn-ports')).toHaveTextContent('49152-49252');
    expect(within(page).getByTestId('callset-config-state').textContent).not.toContain('Server ,');
    await u.click(within(page).getByTestId('callset-enabled'));
    await u.click(within(page).getByTestId('callset-save'));
    const dialog = await screen.findByTestId('callset-dialog');
    await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
    await u.type(within(dialog).getByTestId('callset-dialog-reason'), 'The test switches calls on');
    await u.click(within(dialog).getByTestId('callset-dialog-submit'));
    expect(await within(page).findByTestId('callset-enabled')).toBeChecked();
    await u.click(within(page).getByTestId('callset-config-open'));
    const cfgDialog = await screen.findByTestId('callset-config-dialog');
    await u.selectOptions(within(cfgDialog).getByTestId('callset-mode'), 'cloud');
    await u.type(within(cfgDialog).getByTestId('callset-url'), 'wss://calls.example.test');
    await u.type(within(cfgDialog).getByTestId('callset-apikey'), 'test-key');
    await u.type(within(cfgDialog).getByTestId('callset-secret'), 'test-secret');
    await u.type(within(cfgDialog).getByTestId('callset-config-dialog-reason'), 'The test configures the server');
    await u.click(within(cfgDialog).getByTestId('callset-config-dialog-submit'));
    expect((await within(page).findByTestId('callset-config-state')).textContent).toContain('wss://calls.example.test');
    expect(within(page).getByTestId('callset-config-state').textContent).toContain('secret is stored');
  });

  it('the audio/video device test opens the microphone and camera and stops every track', async () => {
    const stop = vi.fn();
    const track = { stop } as unknown as MediaStreamTrack;
    const stream = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => stream) },
    });
    await signIn('pm');
    settingsAt();
    const u = userEvent.setup();
    const page = await screen.findByTestId('page-calls-settings');
    await u.click(within(page).getByTestId('callset-device-open'));
    expect(await within(page).findByTestId('callset-device-panel')).toBeInTheDocument();
    expect(await within(page).findByTestId('callset-device-mic')).toHaveTextContent('Microphone is working');
    expect(await within(page).findByTestId('callset-device-cam')).toHaveTextContent('Camera is working');
    await u.click(within(page).getByTestId('callset-device-stop'));
    expect(stop).toHaveBeenCalled();
    expect(within(page).queryByTestId('callset-device-panel')).toBeNull();
  });
});
