import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { DEMO_PASSWORDS } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Security, Two-factor for administrators (S-1 of the security review; migration 3011, contract 0.15.3011): the switch is off in the database; a System Admin turns
 * it on with a reason and a step-up, it shows in force, and turning it off again is as easy. */
/** Resolves with the ApiError of a call that must fail. */
const fail = (p: Promise<unknown>) => p.then(() => { throw new Error('expected the call to fail'); }, (e: ApiError) => e);
const page = (opts = {}) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/mfa', ...opts });

describe('Settings, Two-factor for administrators', () => {
  it('shows the switch off, turns it on with a reason after the step-up, shows it in force, and turns it off again', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-mfa-admins')).toBeInTheDocument();
    expect(screen.getByTestId('mfaadmins-enabled')).not.toBeChecked();
    expect(screen.getByTestId('mfaadmins-global-note')).toBeInTheDocument();
    expect(screen.getByTestId('mfaadmins-self-enrol')).toHaveAttribute('href', '/profile#two-factor');
    expect(screen.getByTestId('mfaadmins-save')).toBeDisabled();
    await u.click(screen.getByTestId('mfaadmins-enabled'));
    await u.click(screen.getByTestId('mfaadmins-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('mfaadmins-dialog-reason'), 'Fresh install default');
    await u.click(screen.getByTestId('mfaadmins-dialog-submit'));
    expect(await screen.findByTestId('mfaadmins-in-force')).toBeInTheDocument();
    expect(screen.getByTestId('mfaadmins-updated')).toHaveTextContent(/Last changed by/);
    // turning it off again is as easy
    await u.click(screen.getByTestId('mfaadmins-enabled'));
    await u.click(screen.getByTestId('mfaadmins-save'));
    await u.type(await screen.findByTestId('mfaadmins-dialog-reason'), 'Back to off');
    await u.click(screen.getByTestId('mfaadmins-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('mfaadmins-in-force')).toBeNull());
  });

  it('while on, a System Admin without two-factor cannot sign in with a password alone (401 mfa_required)', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-mfa-admins')).toBeInTheDocument();
    await u.click(screen.getByTestId('mfaadmins-enabled'));
    await u.click(screen.getByTestId('mfaadmins-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('mfaadmins-dialog-reason'), 'Fresh install default');
    await u.click(screen.getByTestId('mfaadmins-dialog-submit'));
    expect(await screen.findByTestId('mfaadmins-in-force')).toBeInTheDocument();
    // the mock server now refuses a password-only sign-in for the System Admin account
    const r = await fail(api.post('/auth/local/login', { body: { identifier: '1001', password: DEMO_PASSWORDS.pm } }));
    expect(r.problem.code).toBe('mfa_required');
  });
});
