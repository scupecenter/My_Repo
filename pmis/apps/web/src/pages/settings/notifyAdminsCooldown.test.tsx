import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { NotifyAdminsCooldown } from '@/api/types';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** The admin door for the guarded key notify_admins.cooldown_minutes (migration 9640, contract 0.15.9640): Settings > Alerts > Notify admins cooldown. */
const settings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/notify-admins' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const minutes = () => (screen.getByTestId('notify-admins-cooldown-minutes') as HTMLInputElement).value;

describe('Settings > Alerts > Notify admins cooldown', () => {
  it('shows the current cooldown, the valid range and the change log', async () => {
    await signIn('pm');
    settings();
    expect(await screen.findByTestId('page-notify-admins-cooldown')).toBeInTheDocument();
    expect(minutes()).toBe('60');
    expect(screen.getByTestId('notify-admins-cooldown-save')).toBeDisabled();
    expect(screen.getByTestId('notify-admins-cooldown-trail')).toBeInTheDocument();
  });

  it('saves a new cooldown with a reason; the API read follows', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    settings();
    const input = await screen.findByTestId('notify-admins-cooldown-minutes');
    await u.clear(input);
    await u.type(input, '120');
    await u.click(screen.getByTestId('notify-admins-cooldown-save'));
    expect(await screen.findByTestId('notify-admins-cooldown-confirm')).toHaveTextContent('Change the cooldown to 120 minutes?');
    await u.type(screen.getByTestId('notify-admins-cooldown-dialog-reason'), 'Settings-completeness audit P18, gap 16');
    await u.click(screen.getByTestId('notify-admins-cooldown-dialog-submit'));
    await waitFor(() => expect(minutes()).toBe('120'));
    const s = await api.get<NotifyAdminsCooldown>('/settings/notify-admins/cooldown');
    expect(s).toMatchObject({ cooldown_minutes: 120, updated_by: { employee_id: '1001' } });
  });

  it('is read-only for a user who may not change it, and the API refuses the change', async () => {
    await signIn('engineer');
    settings();
    expect(await screen.findByTestId('notify-admins-cooldown-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('notify-admins-cooldown-minutes')).toBeDisabled();
    expect(screen.queryByTestId('notify-admins-cooldown-save')).toBeNull();
    const cur = await api.get<NotifyAdminsCooldown>('/settings/notify-admins/cooldown');
    expect(await errCode(api.put('/settings/notify-admins/cooldown', { version: cur.version, body: { cooldown_minutes: 30, reason: 'Not mine' } }))).toBe('403:action_forbidden');
  });
});
