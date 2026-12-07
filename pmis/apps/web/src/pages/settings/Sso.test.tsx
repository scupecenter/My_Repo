import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { App } from '@/App';
import { sso } from '@/mocks/sso';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > SSO (N-065, 0906 / 0.15.906): SSO sign-in with OpenID Connect, off by default; the sign-in page
 * shows the SSO button from the public read while it is on; the local sign-in is unchanged. */
describe('SSO settings', () => {
  afterEach(() => { Object.assign(sso, { enabled: false, issuer_url: '', client_id: '', has_secret: false, scopes: 'openid profile email', button_en: '', button_ar: '' }); });

  it('a System Admin configures and turns SSO on; the state and the public read show it', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso');
    expect(screen.getByTestId('sso-save')).toBeDisabled();
    await u.click(screen.getByTestId('sso-enabled'));
    await u.type(screen.getByTestId('sso-issuer'), 'https://idp.example.ly/tenant');
    await u.type(screen.getByTestId('sso-client-id'), 'workspace-app');
    await u.type(screen.getByTestId('sso-secret'), 'top-secret-value');
    await u.type(screen.getByTestId('sso-button-en'), 'Sign in with Example ID');
    expect(screen.getByTestId('sso-save')).toBeEnabled();
    await u.click(screen.getByTestId('sso-save'));
    const dialog = await screen.findByTestId('sso-dialog');
    expect(dialog.textContent).toContain('SSO');
    await u.type(screen.getByTestId('sso-dialog-reason'), 'Connect the organization IdP');
    await u.click(screen.getByTestId('sso-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ enabled: boolean; issuer_url: string; has_secret: boolean; button_en: string }>('/settings/sso');
    expect(st.enabled).toBe(true);
    expect(st.issuer_url).toBe('https://idp.example.ly/tenant');
    expect(st.has_secret).toBe(true);
    expect(st.button_en).toBe('Sign in with Example ID');
    const pub = await api.get<{ enabled: boolean; button_en: string }>('/settings/sso/public');
    expect(pub.enabled).toBe(true);
    expect(pub.button_en).toBe('Sign in with Example ID');
    // the secret is never returned: only has_secret
    expect(JSON.stringify(st)).not.toContain('top-secret-value');
  });

  it('turning SSO on without an https issuer or a client id cannot be saved', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso');
    await u.click(screen.getByTestId('sso-enabled'));
    expect(screen.getByTestId('sso-save')).toBeDisabled();
    await u.type(screen.getByTestId('sso-issuer'), 'http://idp.example.ly');
    await u.type(screen.getByTestId('sso-client-id'), 'workspace-app');
    expect(screen.getByTestId('sso-save')).toBeDisabled();
  });

  it('while SSO is on the sign-in page shows the button with the configured text', async () => {
    Object.assign(sso, { enabled: true, issuer_url: 'https://idp.example.ly', client_id: 'workspace-app', button_en: 'Sign in with Example ID', button_ar: '' });
    renderApp(<App />, { route: '/login' });
    expect(await screen.findByTestId('login-sso')).toHaveTextContent('Sign in with Example ID');
  });

  it('while SSO is off the sign-in page shows no SSO button', async () => {
    renderApp(<App />, { route: '/login' });
    await screen.findByTestId('login-submit');
    expect(screen.queryByTestId('login-sso')).not.toBeInTheDocument();
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-sso')).toBeInTheDocument();
  });
});
