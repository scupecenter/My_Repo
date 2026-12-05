import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Contract 0.15.5155: how many hours an invitation link works, editable in Settings > Security > Invitation links with its own reason and audit. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/invites' });
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('invitation link lifetime', () => {
  it('shows 72 hours by default, refuses a value outside 1 to 720 in the form, saves with a reason and moves the version', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const input = await screen.findByTestId('invitation-expiry-hours');
    expect(input).toHaveValue(72);
    expect(screen.getByTestId('invitation-expiry-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, '721');
    expect(screen.getByTestId('invitation-expiry-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('invitation-expiry-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, '48');
    await u.click(screen.getByTestId('invitation-expiry-save'));
    await u.type(await screen.findByTestId('invitation-expiry-dialog-reason'), 'Owner shortened the invitation window');
    await u.click(screen.getByTestId('invitation-expiry-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('invitation-expiry-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('invitation-expiry-hours')).toHaveValue(48);
  }, 30_000);

  it('the server refuses hours outside 1 to 720, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/invitation-expiry');
    expect(await errCode(api.put('/settings/invitation-expiry', { version: cur.version, body: { hours: 0, reason: 'Range test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/invitation-expiry', { version: cur.version, body: { hours: 721, reason: 'Range test' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/invitation-expiry', { version: cur.version, body: { hours: 24, reason: '' } }))).toBe('422:validation_failed');
    expect(await errCode(api.put('/settings/invitation-expiry', { version: cur.version + 5, body: { hours: 24, reason: 'Stale test' } }))).toBe('412:precondition_failed');
  });
});
