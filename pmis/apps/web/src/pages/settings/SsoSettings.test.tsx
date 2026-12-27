import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aaa, sso } from '@/mocks/sso';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > SSO (migration 9632, audit gap #8): single sign-on with Microsoft 365 / Entra ID (OIDC),
 * SCIM provisioning, and the SAML settings surface. Everything is off by default; secrets are write-only. */
describe('SSO settings', () => {
  afterEach(() => {
    Object.assign(sso, { enabled: false, tenant_id: '', oidc_enabled: false, saml_enabled: false, jit_provision: false,
      allowed_domains: [], oidc_client_id: '', oidc_scopes: 'openid profile email offline_access', client_secret_set: false,
      saml_entity_id: '', saml_idp_sso_url: '', saml_idp_entity_id: '',
      saml_nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', saml_idp_cert_set: false,
      ldap_enabled: false, ldap_url: '', ldap_start_tls: true, ldap_bind_dn: '', ldap_bind_password_set: false,
      ldap_base_dn: '', ldap_user_filter: '(sAMAccountName={username})', ldap_username_attribute: 'sAMAccountName',
      ldap_email_attribute: 'mail', ldap_display_name_attribute: 'displayName', ldap_group_base_dn: '',
      ldap_group_filter: '(member={dn})', ldap_timeout_ms: 5000, ldap_tls_reject_unauthorized: true,
      ldap_bind_mode: 'search', ldap_direct_bind_dn: '', ldap_group_sync_enabled: false, ldap_group_name_attribute: 'cn',
      version: 1, updated_at: null, updated_by: null });
  });

  it('a System Admin turns OIDC on with tenant, client id and a secret; the state shows it and the secret is never returned', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso-settings');
    expect(screen.getByTestId('sso-save')).toBeDisabled();
    await u.click(screen.getByTestId('sso-enabled'));
    await u.type(screen.getByTestId('sso-tenant'), '11111111-1111-1111-1111-111111111111');
    await u.type(screen.getByTestId('sso-client-id'), '22222222-2222-2222-2222-222222222222');
    await u.type(screen.getByTestId('sso-client-secret'), 'demo-secret-12345678');
    await u.click(screen.getByTestId('sso-oidc-enabled'));
    expect(screen.getByTestId('sso-save')).toBeEnabled();
    await u.click(screen.getByTestId('sso-save'));
    const dialog = await screen.findByTestId('sso-dialog');
    expect(dialog.textContent).toContain('single sign-on');
    await u.type(screen.getByTestId('sso-dialog-reason'), 'Entra app registration');
    await u.click(screen.getByTestId('sso-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ enabled: boolean; oidc_enabled: boolean; client_secret_set: boolean; client_secret?: string }>('/settings/sso');
    expect(st.enabled).toBe(true);
    expect(st.oidc_enabled).toBe(true);
    expect(st.client_secret_set).toBe(true);
    expect(st).not.toHaveProperty('client_secret');
  });

  it('SAML, Passkeys and the AAA section are shown; AAA is OFF by default and saves off', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso-settings');
    expect(screen.getByTestId('sso-saml-enabled')).toBeEnabled();
    expect(screen.getByTestId('sso-passkeys')).toBeInTheDocument();
    expect(screen.getByTestId('sso-aaa-radius-enabled')).not.toBeChecked();
    expect(screen.getByTestId('sso-aaa-tacacs-enabled')).not.toBeChecked();
    await u.type(screen.getByTestId('sso-aaa-radius-host'), '10.0.0.10');
    await u.type(screen.getByTestId('sso-aaa-radius-allowlist'), '10.0.0.10');
    await u.type(screen.getByTestId('sso-aaa-radius-secret'), 'demo-aaa-secret');
    await u.type(screen.getByTestId('sso-aaa-radius-reason'), 'AAA registration');
    await u.click(screen.getByTestId('sso-aaa-radius-save'));
    await screen.findByTestId('toast');
    expect(aaa.radius).toMatchObject({ enabled: false, host: '10.0.0.10', has_secret: true });
    expect(JSON.stringify(aaa)).not.toContain('demo-aaa-secret');
    Object.assign(aaa.radius, { enabled: false, host: '', port: 1812, allowlist: [], has_secret: false });
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-sso')).toBeInTheDocument();
  });
});
