import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminApi, API, startApp, superDb } from './helpers';

/** Migration 9632: SSO settings (OIDC/SAML/SCIM) and SCIM group provisioning. Off by default; secrets write-only. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const SECRET = 'test-scim-sso-secret-0123456789';
const TAG = `${Date.now()}`;
const TENANT = '11111111-1111-1111-1111-111111111111';
const CLIENT = '22222222-2222-2222-2222-222222222222';

/** Only the fields the PUT accepts; the GET also carries read-only fields the PUT refuses. */
const writable = (g: Record<string, unknown>) => ({
  enabled: g.enabled, tenant_id: g.tenant_id, oidc_enabled: g.oidc_enabled, saml_enabled: g.saml_enabled,
  jit_provision: g.jit_provision, allowed_domains: g.allowed_domains, oidc_client_id: g.oidc_client_id,
  oidc_scopes: g.oidc_scopes, saml_entity_id: g.saml_entity_id, saml_idp_sso_url: g.saml_idp_sso_url,
  saml_idp_entity_id: g.saml_idp_entity_id, saml_nameid_format: g.saml_nameid_format,
  ldap_enabled: g.ldap_enabled, ldap_url: g.ldap_url, ldap_start_tls: g.ldap_start_tls,
  ldap_bind_dn: g.ldap_bind_dn, ldap_base_dn: g.ldap_base_dn, ldap_user_filter: g.ldap_user_filter,
  ldap_username_attribute: g.ldap_username_attribute, ldap_email_attribute: g.ldap_email_attribute,
  ldap_display_name_attribute: g.ldap_display_name_attribute, ldap_group_base_dn: g.ldap_group_base_dn,
  ldap_group_filter: g.ldap_group_filter, ldap_timeout_ms: g.ldap_timeout_ms,
  ldap_tls_reject_unauthorized: g.ldap_tls_reject_unauthorized, ldap_bind_mode: g.ldap_bind_mode,
  ldap_direct_bind_dn: g.ldap_direct_bind_dn, ldap_group_sync_enabled: g.ldap_group_sync_enabled,
  ldap_group_name_attribute: g.ldap_group_name_attribute,
  saml_idp_metadata_url: g.saml_idp_metadata_url, saml_acs_url: g.saml_acs_url,
  saml_require_signed_assertions: g.saml_require_signed_assertions,
  saml_clock_skew_seconds: g.saml_clock_skew_seconds, saml_email_attribute: g.saml_email_attribute,
  saml_display_name_attribute: g.saml_display_name_attribute, saml_groups_attribute: g.saml_groups_attribute,
  saml_group_sync_enabled: g.saml_group_sync_enabled, saml_group_mapping: g.saml_group_mapping,
  saml_jit_enabled: g.saml_jit_enabled, saml_jit_require_allowed_domain: g.saml_jit_require_allowed_domain,
  saml_button_text_en: g.saml_button_text_en, saml_button_text_ar: g.saml_button_text_ar,
});

describe('SSO settings (9632)', () => {
  it('GET returns the off-by-default preset and never returns a secret', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    expect(got.status).toBe(200);
    expect(got.body.enabled).toBe(false);
    expect(got.body.oidc_enabled).toBe(false);
    expect(got.body.saml_enabled).toBe(false);
    expect(got.body.saml_available).toBe(true);
    expect(got.body.saml_require_signed_assertions).toBe(true);
    expect(got.body.saml_jit_enabled).toBe(false);
    expect(got.body.client_secret_set).toBe(false);
    expect(got.body.saml_idp_cert_set).toBe(false);
    expect(got.body).not.toHaveProperty('client_secret');
    expect(got.body).not.toHaveProperty('saml_idp_cert');
    expect(got.body.ldap_enabled).toBe(false);
    expect(got.body.ldap_bind_password_set).toBe(false);
    expect(got.body).not.toHaveProperty('ldap_bind_password');
    const ldapTest = await api.call('post', '/settings/sso/test-connection', { provider: 'ldap' });
    expect(ldapTest.status).toBe(200);
    expect(ldapTest.body.ok).toBe(false);
  });

  it('OIDC login when disabled is refused', async () => {
    const r = await request(app.getHttpServer()).get(`${API}/auth/sso/oidc/login`);
    expect(r.status).toBe(403);
  });

  it('LDAP login when disabled is a plain refusal with no session (9632)', async () => {
    const r = await request(app.getHttpServer()).post(`${API}/auth/sso/ldap/login`)
      .send({ username: 'john', password: 'secret' });
    expect(r.status).toBe(403);
    expect(r.headers['set-cookie']).toBeUndefined();
  });

  it('SAML metadata is public and the ACS refuses while SAML is off (9632)', async () => {
    const meta = await request(app.getHttpServer()).get(`${API}/auth/sso/saml/metadata`);
    expect(meta.status).toBe(200);
    expect(meta.headers['content-type']).toContain('application/xml');
    expect(meta.text).toContain('EntityDescriptor');
    const acs = await request(app.getHttpServer()).post(`${API}/auth/sso/saml/acs`).send({ SAMLResponse: 'x' });
    expect(acs.status).toBe(403);
  });

  it('PUT without a reason is refused; a System Admin saves it and the secrets are never returned', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const noReason = await api.call('put', '/settings/sso', { ...writable(got.body), enabled: true, reason: '' },
      { 'If-Match': `"${got.body.version}"` });
    expect(noReason.status).toBe(422);
    const saved = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: true, tenant_id: TENANT, oidc_enabled: true, saml_enabled: false,
      jit_provision: true, allowed_domains: [], oidc_client_id: CLIENT,
      oidc_scopes: 'openid profile email offline_access', client_secret: 'test-oidc-secret-0123456789',
      reason: 'sso settings test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.oidc_enabled).toBe(true);
    expect(saved.body.client_secret_set).toBe(true);
    expect(saved.body).not.toHaveProperty('client_secret');
    expect(saved.body).not.toHaveProperty('saml_idp_cert');
  });

  it('SAML needs the complete IdP configuration; metadata XML import enables it and login redirects (9632)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const incomplete = await api.call('put', '/settings/sso', { ...writable(got.body), saml_enabled: true, reason: 'saml incomplete test' },
      { 'If-Match': `"${got.body.version}"` });
    expect(incomplete.status).toBe(422);
    // TEST-ONLY self-signed IdP certificate, generated here; no private key is stored.
    const dir = mkdtempSync(join(tmpdir(), 'saml-settings-test-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test-idp.example.invalid', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
    const cert = readFileSync(join(dir, 'c.pem'), 'utf8').trim();
    rmSync(dir, { recursive: true, force: true });
    const certB64 = cert.replace('-----BEGIN CERTIFICATE-----', '').replace('-----END CERTIFICATE-----', '').replace(/\s+/g, '');
    const metadataXml = `<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="https://idp.example.invalid/metadata"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>${certB64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</md:NameIDFormat><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="https://idp.example.invalid/sso"/></md:IDPSSODescriptor></md:EntityDescriptor>`;
    const got2 = await api.call('get', '/settings/sso');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(got2.body), enabled: true, saml_enabled: true, saml_idp_metadata_xml: metadataXml,
      saml_entity_id: 'https://sp.example.invalid/api/v1/auth/sso/saml',
      saml_acs_url: 'https://sp.example.invalid/api/v1/auth/sso/saml/acs',
      saml_group_sync_enabled: true,
      saml_group_mapping: [{ idp_group: 'Engineering', local_group: 'Site Engineers' }],
      saml_jit_enabled: true, reason: 'saml metadata import test',
    }, { 'If-Match': `"${got2.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.saml_enabled).toBe(true);
    expect(saved.body.saml_idp_entity_id).toBe('https://idp.example.invalid/metadata');
    expect(saved.body.saml_idp_sso_url).toBe('https://idp.example.invalid/sso');
    expect(saved.body.saml_idp_cert_set).toBe(true);
    expect(saved.body).not.toHaveProperty('saml_idp_cert');
    const tested = await api.call('post', '/settings/sso/test-connection', { provider: 'saml' });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(true);
    const login = await request(app.getHttpServer()).get(`${API}/auth/sso/saml/login`).redirects(0);
    expect(login.status).toBe(302);
    expect(String(login.headers.location)).toContain('https://idp.example.invalid/sso?SAMLRequest=');
    const pub = await request(app.getHttpServer()).get(`${API}/settings/sso/public`);
    expect(pub.body.saml_enabled).toBe(true);
    expect(pub.body.saml_login_url).toBe('/api/v1/auth/sso/saml/login');
  });

  it('SCIM Groups create / read / patch / deactivate (9632)', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'sso scim groups test',
    });
    expect(saved.status).toBe(200);

    const email = `scim.group.${TAG}@example.test`;
    await request(app.getHttpServer()).post(`${API}/scim/v2/Users`).set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: `ext-sso-user-${TAG}`, userName: email, displayName: 'Group Member', active: true, emails: [{ value: email, primary: true }] })
      .expect(201);

    const ext = `ext-sso-group-${TAG}`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Groups`).set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: ext, displayName: 'SSO Test Group', active: true, members: [`ext-sso-user-${TAG}`] });
    expect(created.status).toBe(201);
    expect(created.body.displayName).toBe('SSO Test Group');
    expect(created.body.members).toEqual([{ value: `ext-sso-user-${TAG}` }]);

    const read = await request(app.getHttpServer()).get(`${API}/scim/v2/Groups/${ext}`).set('Authorization', `Bearer ${SECRET}`);
    expect(read.status).toBe(200);
    expect(read.body.externalId).toBe(ext);

    const patched = await request(app.getHttpServer()).patch(`${API}/scim/v2/Groups/${ext}`).set('Authorization', `Bearer ${SECRET}`)
      .send({ Operations: [{ op: 'Replace', path: 'members', value: [] }] });
    expect(patched.status).toBe(200);
    expect(patched.body.members).toEqual([]);

    const deactivated = await request(app.getHttpServer()).delete(`${API}/scim/v2/Groups/${ext}`).set('Authorization', `Bearer ${SECRET}`);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.active).toBe(false);
    const row = await db.query('SELECT is_active FROM groups WHERE name = $1', ['SSO Test Group']);
    expect(row.rows[0].is_active).toBe(false);

    const noToken = await request(app.getHttpServer()).get(`${API}/scim/v2/Groups/${ext}`);
    expect(noToken.status).toBe(401);
  });

  it('LDAP enabled with a test address refuses sign-in without a network call; direct mode needs its template (9632)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: true, ldap_enabled: true, ldap_bind_mode: 'search',
      ldap_url: 'ldaps://dc.example.invalid', ldap_base_dn: 'DC=example,DC=com',
      ldap_user_filter: '(sAMAccountName={username})', ldap_bind_dn: '',
      reason: 'ldap sign-in test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.ldap_enabled).toBe(true);
    expect(saved.body.ldap_bind_mode).toBe('search');

    const login = await request(app.getHttpServer()).post(`${API}/auth/sso/ldap/login`)
      .send({ username: 'john', password: 'secret' });
    expect(login.status).toBe(502); // fake-safe: the test address never gets a network call
    expect(login.headers['set-cookie']).toBeUndefined();

    const got2 = await api.call('get', '/settings/sso');
    const noTemplate = await api.call('put', '/settings/sso', {
      ...writable(got2.body), ldap_bind_mode: 'direct', ldap_direct_bind_dn: '',
      reason: 'ldap direct template test',
    }, { 'If-Match': `"${got2.body.version}"` });
    expect(noTemplate.status).toBe(422);

    const got3 = await api.call('get', '/settings/sso');
    const direct = await api.call('put', '/settings/sso', {
      ...writable(got3.body), ldap_bind_mode: 'direct',
      ldap_direct_bind_dn: 'uid={username},OU=People,DC=example,DC=com',
      ldap_group_sync_enabled: true, ldap_group_name_attribute: 'cn',
      reason: 'ldap direct mode test',
    }, { 'If-Match': `"${got3.body.version}"` });
    expect(direct.status).toBe(200);
    expect(direct.body.ldap_bind_mode).toBe('direct');
    expect(direct.body.ldap_group_sync_enabled).toBe(true);
  });

  it('AAA config is OFF by default, secret never returned, delete removes it (package 57)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso/aaa');
    expect(got.status).toBe(200);
    expect(got.body.radius).toMatchObject({ enabled: false, host: '', port: 1812, has_secret: false });
    expect(got.body.tacacs).toMatchObject({ enabled: false, host: '', port: 49, has_secret: false });
    expect(got.body.catalog.capabilities).toEqual(['radius', 'tacacs']);
    const saved = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: false, host: '10.0.0.10', port: 1812,
      allowlist: ['10.0.0.10'], secret: 'test-aaa-shared-secret', reason: 'aaa settings test',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.radius).toMatchObject({ enabled: false, host: '10.0.0.10', has_secret: true });
    expect(JSON.stringify(saved.body)).not.toContain('test-aaa-shared-secret');
    // Enabling without a recorded test for the exact fingerprint is refused.
    const enable = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: true, host: '10.0.0.10', port: 1812,
      allowlist: ['10.0.0.10'], reason: 'aaa enable without test',
    });
    expect(enable.status).toBe(422);
    const deleted = await api.call('delete', '/settings/sso/aaa', { protocol: 'radius', reason: 'aaa delete test' });
    expect(deleted.status).toBe(200);
    const after = await api.call('get', '/settings/sso/aaa');
    expect(after.body.radius).toMatchObject({ enabled: false, host: '', has_secret: false });
  });

  it('SCIM sync paginates Users and Groups with totalResults (package 10)', async () => {
    const users = await request(app.getHttpServer())
      .get(`${API}/scim/v2/Users?startIndex=1&count=1`).set('Authorization', `Bearer ${SECRET}`);
    expect(users.status).toBe(200);
    expect(users.body.startIndex).toBe(1);
    expect(users.body.itemsPerPage).toBeLessThanOrEqual(1);
    expect(users.body.totalResults).toBeGreaterThanOrEqual(users.body.itemsPerPage);
    const groups = await request(app.getHttpServer())
      .get(`${API}/scim/v2/Groups?startIndex=2&count=1`).set('Authorization', `Bearer ${SECRET}`);
    expect(groups.status).toBe(200);
    expect(groups.body.startIndex).toBe(2);
    expect(groups.body.itemsPerPage).toBeLessThanOrEqual(1);
  });

  it('complete SSO delete returns everything to OFF and keeps the audit log', async () => {
    const { api } = await adminApi(app, db);
    const deleted = await api.call('delete', '/settings/sso', { reason: 'sso complete delete test' });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const got = await api.call('get', '/settings/sso');
    expect(got.body.enabled).toBe(false);
    expect(got.body.oidc_enabled).toBe(false);
    expect(got.body.saml_enabled).toBe(false);
    expect(got.body.ldap_enabled).toBe(false);
    expect(got.body.client_secret_set).toBe(false);
    expect(got.body.saml_idp_cert_set).toBe(false);
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'sso_config_delete'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });
});
