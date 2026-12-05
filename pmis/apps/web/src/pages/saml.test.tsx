import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Login } from './Login';
import { SettingsRoutes } from './settings/Settings';

/** FT-03 (migration 4264): Settings > Integrations > SAML and the sign-in page button. */
const CERT = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
const settings = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/integrations/saml' });

describe('SAML settings', () => {
  it('is off by default, shows the ACS and metadata URLs, saves the provider with a reason, and turns on with If-Match', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    settings();
    const on = (await screen.findByTestId('saml-enabled')) as HTMLInputElement;
    expect(on.checked).toBe(false);
    expect((screen.getByTestId('saml-sp-acs') as HTMLInputElement).value).toMatch(/\/auth\/saml\/acs$/);
    expect(screen.getByTestId('saml-metadata').getAttribute('href')).toMatch(/\/auth\/saml\/metadata$/);
    await u.click(screen.getByTestId('saml-idp-add'));
    await u.type(screen.getByTestId('saml-idp-label'), 'Okta');
    await u.type(screen.getByTestId('saml-idp-entity'), 'http://www.okta.com/abc');
    await u.type(screen.getByTestId('saml-idp-sso'), 'https://idp.example/sso');
    await u.click(screen.getByTestId('saml-idp-cert'));
    await u.paste(CERT);
    await u.type(screen.getByLabelText(/reason/i), 'add okta');
    await u.click(screen.getByTestId('saml-idp-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('saml-idps').textContent).toContain('Okta'));
    await u.click(screen.getByTestId('saml-enabled'));
    await u.type(screen.getByTestId('saml-sp-entity'), 'https://pmis.example/saml');
    await u.clear(screen.getByTestId('saml-sp-acs'));
    await u.type(screen.getByTestId('saml-sp-acs'), 'https://pmis.example/api/v1/auth/saml/acs');
    await u.click(screen.getByTestId('saml-sp-save'));
    await u.type(screen.getByLabelText(/reason/i), 'turn on');
    await u.click(screen.getByTestId('saml-sp-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ sp: { enabled: boolean; version: number } }>('/settings/integrations/saml')).sp).toMatchObject({ enabled: true, version: 1 }));
  });

  it('refuses a stale version, a non-https URL and a missing reason', async () => {
    await signIn('pm');
    const code = (p: Promise<unknown>) => p.then(() => 0, (e: { status: number }) => e.status);
    const cur = await api.get<{ sp: { version: number } }>('/settings/integrations/saml');
    const sp = { entity_id: 'x', acs_url: 'https://a.example/acs', enabled: false, reason: 'try it' };
    expect(await code(api.put('/settings/integrations/saml/sp', { version: cur.sp.version + 9, body: sp }))).toBe(409);
    expect(await code(api.put('/settings/integrations/saml/sp', { version: cur.sp.version, body: { ...sp, acs_url: 'http://a.example' } }))).toBe(422);
    expect(await code(api.put('/settings/integrations/saml/sp', { version: cur.sp.version, body: { ...sp, reason: '' } }))).toBe(422);
  });

  it('a non-admin cannot read the settings', async () => {
    await signIn('engineer');
    const r = await api.get('/settings/integrations/saml').then(() => 0, (e: { status: number }) => e.status);
    expect(r).toBe(403);
  });
});

describe('IdP edit keeps the stored certificate', () => {
  it('saves an edit with no certificate in the body', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    await api.put('/settings/integrations/saml/idps/new', { version: 0, body: { entity_id: 'idp2', label: 'Azure', sso_url: 'https://idp.example/sso2', slo_url: null, certificate: CERT, nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', email_attribute: 'mail', first_name_attribute: 'gn', last_name_attribute: 'sn', jit_provision: false, enforce_sso: false, enabled: true, reason: 'add idp' } });
    settings();
    const edit = (await screen.findAllByTestId(/^saml-idp-edit-/)).at(-1)!;
    await u.click(edit);
    expect((screen.getByTestId('saml-idp-cert') as HTMLTextAreaElement).value).toBe('');
    await u.type(screen.getByTestId('saml-idp-label'), ' 2');
    await u.type(screen.getByLabelText(/reason/i), 'rename');
    await u.click(screen.getByTestId('saml-idp-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('saml-idps').textContent).toContain('Azure 2'));
  });
});

describe('account links', () => {
  it('allows a link, refuses to repeat it, and takes it back', async () => {
    await signIn('pm');
    const uid = '22222222-2222-4222-8222-222222222222';
    const code = (p: Promise<unknown>) => p.then(() => 0, (e: { status: number }) => e.status);
    const put = (allowed: boolean) => api.put<{ saml_link_allowed: boolean }>(`/settings/integrations/saml/users/${uid}/link`, { body: { allowed, reason: 'finance lead' } });
    expect((await put(true)).saml_link_allowed).toBe(true);
    expect(await code(put(true))).toBe(409);
    expect((await put(false)).saml_link_allowed).toBe(false);
  });
});

describe('sign-in page', () => {
  it('shows the SAML button only when SAML is on and a provider is enabled', async () => {
    const view = renderApp(<Routes><Route path="/login" element={<Login />} /></Routes>, { route: '/login' });
    await screen.findByTestId('login-submit');
    expect(screen.queryByTestId(/^login-saml-/)).toBeNull();
    view.unmount();
    await signIn('pm');
    await api.put('/settings/integrations/saml/idps/new', { version: 0, body: { entity_id: 'idp', label: 'Okta', sso_url: 'https://idp.example/sso', slo_url: null, certificate: CERT, nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', email_attribute: 'mail', first_name_attribute: 'gn', last_name_attribute: 'sn', jit_provision: false, enforce_sso: false, enabled: true, reason: 'add idp' } });
    await api.put('/settings/integrations/saml/sp', { version: (await api.get<{ sp: { version: number } }>('/settings/integrations/saml')).sp.version, body: { entity_id: 'e', acs_url: 'https://a.example/acs', enabled: true, reason: 'turn on' } });
    renderApp(<Routes><Route path="/login" element={<Login />} /></Routes>, { route: '/login' });
    expect(await screen.findByTestId(/^login-saml-/)).toBeInTheDocument();
  });
});
