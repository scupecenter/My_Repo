import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { App } from '@/App';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectPresenceSettings } from './settings/ConnectPresenceSettings';

// Presence (8072, contract 0.15.9875; design docs/spec/connect-presence.md): the dots with their shape cues, the top-bar
// presence menu (states, note, clear-after, visibility), the heartbeat gate and Settings > Connect > Presence.
// The mock module is OFF by default; a test turns it on through the real mock door.
const THREAD = '97000000-0000-4000-8000-000000000002';
const presenceOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/connect-presence`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns presence on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
const atApp = (route = '/connect/chat') => renderApp(<App />, { route });

describe('connect presence (8072)', () => {
  it('is hidden while off: no dot in the thread list, no presence menu in the user menu', async () => {
    await signIn('pm');
    atApp('/connect/chat');
    await screen.findByTestId(`thread-${THREAD}`);
    expect(screen.queryByTestId('presence-dot')).toBeNull();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('topbar-user'));
    await screen.findByTestId('user-menu');
    expect(screen.queryByTestId('presence-menu')).toBeNull();
  });

  it('dots ride the thread list and the participants strip with the state on data-status', async () => {
    await signIn('pm');
    await presenceOn();
    at(`/connect/chat/${THREAD}`);
    await screen.findByTestId('thread-title');
    const dots = await screen.findAllByTestId('presence-dot');
    expect(dots.length).toBeGreaterThan(0);
    // The seeded partner never heartbeats: Away (hollow grey circle), never Available.
    expect(dots.every((d) => d.getAttribute('data-status') === 'away')).toBe(true);
  });

  it('the menu sets a held state with a note and a clear-after, and the avatar dot follows', async () => {
    await signIn('pm');
    await presenceOn();
    const u = userEvent.setup();
    atApp('/connect/chat');
    await screen.findByTestId('topbar-user');
    await u.click(screen.getByTestId('topbar-user'));
    const menu = await screen.findByTestId('presence-menu');
    await u.type(within(menu).getByTestId('pres-note'), 'In the field');
    await pickSelect(u, within(menu).getByTestId('pres-clear-after'), '30m');
    await u.click(within(menu).getByTestId('pres-pick-busy'));
    await waitFor(() => {
      const dot = within(screen.getByTestId('topbar-user')).getByTestId('presence-dot');
      expect(dot.getAttribute('data-status')).toBe('busy');
    });
  });

  it('the visibility override rides the profile and the default choice clears the key', async () => {
    await signIn('pm');
    await presenceOn();
    const u = userEvent.setup();
    atApp('/connect/chat');
    await u.click(await screen.findByTestId('topbar-user'));
    const menu = await screen.findByTestId('presence-menu');
    await pickSelect(u, within(menu).getByTestId('pres-visibility'), 'nobody');
    await waitFor(async () => {
      const me = await api.get<{ ui_prefs: { connect?: { presence_visibility?: string } } }>('/me/profile');
      expect(me.ui_prefs.connect?.presence_visibility).toBe('nobody');
    });
    await pickSelect(u, within(menu).getByTestId('pres-visibility'), 'default');
    await waitFor(async () => {
      const me = await api.get<{ ui_prefs: { connect?: { presence_visibility?: string } } }>('/me/profile');
      expect(me.ui_prefs.connect).toBeUndefined();
    });
  });

  it('the settings screen edits every option with a reason and a step-up', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/connect/presence" element={<ConnectPresenceSettings />} /></Routes>, { route: '/settings/connect/presence' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('pres-enabled'));
    const away = screen.getByTestId('pres-away-after');
    await u.clear(away);
    await u.type(away, '15');
    await pickSelect(u, screen.getByTestId('pres-default-visibility'), 'everyone');
    await u.click(screen.getByTestId('pres-show-last-seen'));
    await u.click(screen.getByTestId('pres-save'));
    const dialog = await screen.findByTestId('pres-dialog');
    await api.post('/__mock/step-up');
    await u.type(within(dialog).getByTestId('pres-dialog-reason'), 'Turn presence on for the pilot');
    await u.click(within(dialog).getByTestId('pres-dialog-submit'));
    await screen.findByText(/Last changed by/);
  });

  it('the menu reads in Arabic under the ar locale', async () => {
    await signIn('pm');
    await presenceOn();
    const u = userEvent.setup();
    renderApp(<App />, { route: '/connect/chat', locale: 'ar' });
    await u.click(await screen.findByTestId('topbar-user'));
    const menu = await screen.findByTestId('presence-menu');
    expect(within(menu).getByTestId('pres-pick-dnd').textContent).toContain('عدم الإزعاج');
  });
});
