import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** ENG-4 (contract 0.15.1455): the hourly timer for recurring schedules is a Settings switch under Screens, off by default, with its own reason and audit. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('recurring schedules timer option', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/pm-schedules' });
    const box = await screen.findByTestId('pm-auto-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('pm-auto-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('pm-auto-save'));
    await u.type(await screen.findByTestId('pm-auto-dialog-reason'), 'Issues recur weekly');
    await u.click(screen.getByTestId('pm-auto-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('pm-auto-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('pm-auto-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/pm-schedules/auto');
    expect(await errCode(api.put('/settings/pm-schedules/auto', { version: cur.version, body: { enabled: false, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/pm-schedules/auto', { version: cur.version + 5, body: { enabled: false, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
