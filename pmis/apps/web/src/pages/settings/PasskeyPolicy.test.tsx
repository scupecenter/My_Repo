import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > Passkeys: the passkey policy (trust item 22, migration 12522). An administrator
 * edits it with a reason and a step-up, and deleting it restores the safe defaults. */
describe('passkey policy', () => {
  it('an administrator edits the policy and then deletes it back to the safe defaults', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/passkeys' });
    await screen.findByTestId('passkey-policy');
    expect(screen.getByTestId('passkey-policy-discoverable')).toBeChecked();
    expect(screen.getByTestId('passkey-policy-seconds')).toHaveValue(120);
    expect(screen.getByTestId('passkey-policy-save')).toBeDisabled();
    await u.clear(screen.getByTestId('passkey-policy-seconds'));
    await u.type(screen.getByTestId('passkey-policy-seconds'), '300');
    await u.click(screen.getByTestId('passkey-policy-notify-clone'));
    expect(screen.getByTestId('passkey-policy-save')).toBeEnabled();
    await u.click(screen.getByTestId('passkey-policy-save'));
    await screen.findByTestId('passkey-policy-dialog');
    await u.type(screen.getByTestId('passkey-policy-dialog-reason'), 'Longer signing window');
    await u.click(screen.getByTestId('passkey-policy-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ stepup_signing_seconds: number; notify_on_clone: boolean; is_set: boolean }>('/settings/passkeys/policy');
    expect(st.stepup_signing_seconds).toBe(300);
    expect(st.notify_on_clone).toBe(false);
    expect(st.is_set).toBe(true);
    expect(await screen.findByTestId('passkey-policy-trail')).toBeInTheDocument();

    await u.click(screen.getByTestId('passkey-policy-delete'));
    expect((await screen.findByTestId('passkey-policy-delete-dialog')).textContent).toContain('safe defaults');
    await u.type(screen.getByTestId('passkey-policy-delete-dialog-reason'), 'Back to the defaults');
    await u.click(screen.getByTestId('passkey-policy-delete-dialog-submit'));
    await screen.findByTestId('toast');
    const back = await api.get<{ stepup_signing_seconds: number; notify_on_clone: boolean; is_set: boolean; version: number }>('/settings/passkeys/policy');
    expect(back.stepup_signing_seconds).toBe(120);
    expect(back.notify_on_clone).toBe(true);
    expect(back.is_set).toBe(false);
    expect(back.version).toBe(0);
  });
});
