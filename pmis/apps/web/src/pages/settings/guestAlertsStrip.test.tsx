import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** FINAL-D3 client view (contract 0.15.1377): the alerts strip on the client view is a Settings option under Security, Guest access, off by default, with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/guests' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('client view alerts strip option', () => {
  it('is off by default, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('guest-strip-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('guest-strip-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('guest-strip-save'));
    await u.type(await screen.findByTestId('guest-strip-dialog-reason'), 'Client reviews permits');
    await u.click(screen.getByTestId('guest-strip-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('guest-strip-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('guest-strip-enabled')).toBeChecked();
  }, 30_000);

  it('the server refuses a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/guest-access/alerts-strip');
    expect(await errCode(api.put('/settings/guest-access/alerts-strip', { version: cur.version, body: { enabled: false, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/guest-access/alerts-strip', { version: cur.version + 5, body: { enabled: false, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
