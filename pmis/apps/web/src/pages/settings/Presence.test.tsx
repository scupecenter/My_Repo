import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { PresenceSettings } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { Profile } from '../Profile';
import { SettingsRoutes } from './Settings';

/** Shared presence (N-103, 0903 / 0.15.903): the admin door (Settings > Security > Presence) and the own opt-in (Profile). */
const settingsPage = (path: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: path });

describe('Shared presence', () => {
  it('a System Admin turns the door on for one role with a reason and a step-up', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    settingsPage('/admin/settings/security/presence');
    await screen.findByTestId('page-presence');
    expect(screen.getByTestId('presence-save')).toBeDisabled();
    await u.click(screen.getByTestId('presence-enabled'));
    await u.click(screen.getByTestId('presence-role-pm'));
    expect(screen.getByTestId('presence-save')).toBeEnabled();
    await u.click(screen.getByTestId('presence-save'));
    await screen.findByTestId('presence-dialog');
    await u.type(screen.getByTestId('presence-dialog-reason'), 'Let project managers see who is online');
    await u.click(screen.getByTestId('presence-dialog-submit'));
    await screen.findByTestId('toast');
    await waitFor(async () => {
      const s = await api.get<PresenceSettings>('/settings/presence-settings');
      expect(s.enabled).toBe(true);
      expect(s.visible_to_roles).toEqual(['pm']);
    });
  });

  it('the person opts in on their Profile and appears in the shared list, then opts out', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    // the door (idempotent against test order: only PUT when not already on)
    const cur = await api.get<PresenceSettings>('/settings/presence-settings');
    if (!cur.enabled || !cur.visible_to_roles.includes('pm')) {
      await api.put('/settings/presence-settings', { version: cur.version, body: { enabled: true, visible_to_roles: ['pm'], reason: 'Let project managers see who is online' } });
    }
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/profile" element={<Profile />} /></Routes>, { route: '/profile' });
    await screen.findByTestId('page-profile');
    await screen.findByTestId('profile-presence');
    const cb = await screen.findByTestId('my-presence-share');
    expect(cb).toBeEnabled();
    await u.click(cb);
    await screen.findByTestId('toast');
    await waitFor(async () => expect((await api.get<{ share: boolean }>('/me/presence-share')).share).toBe(true));
    await waitFor(async () => {
      const o = await api.get<{ enabled: boolean; users: { status: string }[] }>('/presence/online');
      expect(o.users.length).toBe(1);
    });
    const list = await screen.findByTestId('presence-online');
    expect(list.textContent).not.toBe('');
    await u.click(screen.getByTestId('my-presence-share'));
    await waitFor(async () => expect((await api.get<{ share: boolean }>('/me/presence-share')).share).toBe(false));
    await waitFor(async () => {
      const o = await api.get<{ users: unknown[] }>('/presence/online');
      expect(o.users.length).toBe(0);
    });
  });

  it('while the door is off the own toggle stays disabled with the hint', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const cur = await api.get<PresenceSettings>('/settings/presence-settings');
    if (cur.enabled) {
      await api.put('/settings/presence-settings', { version: cur.version, body: { enabled: false, visible_to_roles: cur.visible_to_roles, reason: 'Pause shared presence' } });
    }
    renderApp(<Routes><Route path="/profile" element={<Profile />} /></Routes>, { route: '/profile' });
    await screen.findByTestId('page-profile');
    const cb = await screen.findByTestId('my-presence-share');
    expect(cb).toBeDisabled();
    expect(screen.getByTestId('my-presence-hint').textContent).toContain('off for the whole workspace');
  });
});
