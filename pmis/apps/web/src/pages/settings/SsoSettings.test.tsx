import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { samlIdps, sso } from '@/mocks/handlers.settings';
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
      ldap_ca_certificate_set: false, ldap_ca_certificate_expires_at: null, oidc_issuer_url: '',
      ldap_base_dn: '', ldap_user_filter: '(sAMAccountName={username})', ldap_username_attribute: 'sAMAccountName',
      ldap_email_attribute: 'mail', ldap_display_name_attribute: 'displayName', ldap_group_base_dn: '',
      ldap_group_filter: '(member={dn})', ldap_timeout_ms: 5000, ldap_tls_reject_unauthorized: true,
      ldap_bind_mode: 'search', ldap_direct_bind_dn: '', ldap_group_sync_enabled: false, ldap_group_name_attribute: 'cn',
      oidc_group_sync_enabled: false, oidc_group_mapping: [], oidc_client_secret_expires_at: '', saml_idp_slo_url: '',
      enforce_sso: false, link_consent_required: true, scim_enabled: false,
      is_set: false, version: 1, updated_at: null, updated_by: null });
    samlIdps.length = 0;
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

  it('the SAML carrier is complete: toggle, metadata import, group mapping and single logout fields are shown', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso-settings');
    expect(screen.getByTestId('sso-saml-enabled')).toBeEnabled();
    expect(screen.getByTestId('sso-saml-slo-url')).toBeInTheDocument();
    expect(screen.getByTestId('sso-oidc-group-sync')).toBeInTheDocument();
    expect(screen.getByTestId('sso-secret-expiry')).toBeInTheDocument();
    expect(screen.getByTestId('sso-test-scim')).toBeInTheDocument();
    expect(screen.getByTestId('sso-oidc-issuer')).toBeInTheDocument();
    expect(screen.getByTestId('sso-ldap-ca')).toBeInTheDocument();
    expect(screen.getByTestId('sso-saml-logout')).toBeInTheDocument();
  });

  it('the whole configuration can be deleted from the screen and nothing revives', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso-settings');
    expect(screen.queryByTestId('sso-delete')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('sso-tenant'), '11111111-1111-1111-1111-111111111111');
    await u.click(screen.getByTestId('sso-save'));
    await screen.findByTestId('sso-dialog');
    await u.type(screen.getByTestId('sso-dialog-reason'), 'save before delete');
    await u.click(screen.getByTestId('sso-dialog-submit'));
    await screen.findByTestId('toast');
    await u.click(await screen.findByTestId('sso-delete'));
    await screen.findByTestId('sso-delete-dialog');
    await u.type(screen.getByTestId('sso-delete-dialog-reason'), 'delete whole configuration');
    await u.click(screen.getByTestId('sso-delete-dialog-submit'));
    const st = await api.get<{ is_set: boolean; tenant_id: string; enabled: boolean }>('/settings/sso');
    expect(st.is_set).toBe(false);
    expect(st.tenant_id).toBe('');
    expect(st.enabled).toBe(false);
  });

  it('the Identity panels show the preset, IdPs and SCIM, and an IdP can be added (9633)', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/sso' });
    await screen.findByTestId('page-sso-settings');
    expect(await screen.findByTestId('sso-identity-panels')).toBeInTheDocument();
    expect(screen.getByTestId('sso-identity-preset-tenant')).toBeInTheDocument();
    expect(screen.getByTestId('sso-identity-scim-endpoint').textContent).toContain('/api/v1/scim/v2');
    expect(screen.getByTestId('sso-enforce')).toBeInTheDocument();
    expect(screen.getByTestId('sso-link-consent')).toBeChecked();
    await u.type(screen.getByTestId('sso-idp-new-label'), 'Okta');
    await u.type(screen.getByTestId('sso-idp-new-entity'), 'https://okta.example.invalid/metadata');
    await u.type(screen.getByTestId('sso-idp-new-sso'), 'https://okta.example.invalid/sso');
    await u.type(screen.getByTestId('sso-idp-new-cert'), '-----BEGIN CERTIFICATE-----x-----END CERTIFICATE-----');
    await u.click(screen.getByTestId('sso-idp-add'));
    await screen.findByTestId('sso-idp-dialog');
    await u.type(screen.getByTestId('sso-idp-dialog-reason'), 'add Okta IdP');
    await u.click(screen.getByTestId('sso-idp-dialog-submit'));
    expect(await screen.findByText('Okta')).toBeInTheDocument();
    expect(samlIdps).toHaveLength(1);
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-sso')).toBeInTheDocument();
  });
});
