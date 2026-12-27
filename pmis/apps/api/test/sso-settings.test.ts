import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminApi, API, releaseSsoSettingsLock, ssoSettingsLock, startSsoApp, superDbSso } from './helpers';

/** Migration 9632: SSO settings (OIDC/SAML/SCIM) and SCIM group provisioning. Off by default; secrets write-only. */
let app: NestExpressApplication;
let db: Pg;
let lock: Awaited<ReturnType<typeof ssoSettingsLock>>;
beforeAll(async () => {
  lock = await ssoSettingsLock();
  app = await startSsoApp();
  db = await superDbSso();
});
afterAll(async () => {
  // Shared database: leave SCIM off with no stored token and the M365 preset seeded off,
  // exactly as the suites that run after this one expect to find them.
  await db.query("UPDATE ext_integration_settings SET enabled = false, secret_enc = NULL WHERE kind = 'scim'").catch(() => undefined);
  await db.query(`INSERT INTO settings (key, value, description, updated_at)
    VALUES ('security.m365_sso', '{"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}'::jsonb,
      'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default.', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`).catch(() => undefined);
  await app.close();
  await db.end();
  await releaseSsoSettingsLock(lock);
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
  oidc_group_sync_enabled: g.oidc_group_sync_enabled, oidc_group_mapping: g.oidc_group_mapping,
  oidc_client_secret_expires_at: g.oidc_client_secret_expires_at, oidc_issuer_url: g.oidc_issuer_url ?? '',
  saml_idp_slo_url: g.saml_idp_slo_url,
});

/** Package 10 gate: seed a fresh recorded Test Connection pass for the exact
 * stored configuration (the fake IdP cannot answer a live probe in tests). */
const seedSsoTest = async (protocol: 'oidc' | 'saml' | 'ldap', override: Record<string, unknown> = {}) => {
  const { createHash } = await import('node:crypto');
  const row = await db.query("SELECT value FROM settings WHERE key = 'security.m365_sso'");
  const c = { ...(row.rows[0]?.value ?? {}), ...override } as Record<string, unknown>;
  const sha = (v: unknown) => (v ? createHash('sha256').update(String(v)).digest('hex') : '');
  let gate: Record<string, unknown>;
  if (protocol === 'oidc') {
    gate = { p: 'oidc', e: (String(c.oidc_issuer_url ?? '').trim()
      || (c.tenant_id ? `https://login.microsoftonline.com/${c.tenant_id}` : '')).toLowerCase(),
      c: c.oidc_client_id ?? '', s: Boolean(c.oidc_client_secret_enc),
      d: sha(c.oidc_client_secret_enc) };
  } else if (protocol === 'saml') {
    gate = { p: 'saml', e: String(c.saml_idp_sso_url ?? '').toLowerCase(),
      c: c.saml_idp_entity_id ?? '', s: Boolean(c.saml_idp_cert_enc),
      d: sha(c.saml_idp_cert_enc) };
  } else {
    gate = { p: 'ldap', e: String(c.ldap_url ?? '').toLowerCase(), c: c.ldap_bind_dn ?? '',
      s: Boolean(c.ldap_bind_password_enc) || !c.ldap_bind_dn,
      d: sha(c.ldap_bind_password_enc) };
  }
  const fingerprint = createHash('sha256').update(JSON.stringify(gate)).digest('hex');
  const rec = { fingerprint, ok: true, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('security.sso.test', $1::jsonb, 'Packages 10/57 recorded tests (test seed).', now())
     ON CONFLICT (key) DO UPDATE SET value = settings.value || $1::jsonb`,
    [JSON.stringify({ [protocol]: rec })]);
  return fingerprint;
};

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
    expect(got.body.oidc_issuer_url).toBe('');
    expect(got.body.ldap_ca_certificate_set).toBe(false);
    expect(got.body).not.toHaveProperty('ldap_ca_certificate');
    expect(got.body.callback_paths.saml_logout).toBe('/api/v1/auth/sso/saml/sign-out');
    const ldapTest = await api.call('post', '/settings/sso/test-connection', { provider: 'ldap' });
    expect(ldapTest.status).toBe(200);
    expect(ldapTest.body.ok).toBe(false);
  });

  it('OIDC login when disabled is refused', async () => {
    const r = await request(app.getHttpServer()).get(`${API}/auth/sso/oidc/sign-in`);
    expect(r.status).toBe(403);
  });

  it('LDAP login when disabled is a plain refusal with no session (9632)', async () => {
    const r = await request(app.getHttpServer()).post(`${API}/auth/sso/ldap/sign-in`)
      .send({ username: 'john', password: 'secret' });
    expect(r.status).toBe(403);
    expect(r.headers['set-cookie']).toBeUndefined();
  });

  it('SAML metadata is public and the ACS refuses while SAML is off (9632)', async () => {
    const meta = await request(app.getHttpServer()).get(`${API}/auth/sso/saml/metadata`);
    expect(meta.status).toBe(200);
    expect(meta.headers['content-type']).toContain('application/xml');
    expect(meta.text).toContain('EntityDescriptor');
    const acs = await request(app.getHttpServer()).post(`${API}/auth/sso/saml/acs`).send({ SAMLResponse: 'x' }).redirects(0);
    // Every ACS failure redirects to the sign-in page with the generic sso_error
    // and no session cookie; SAML off is the same refusal, never a sign-in.
    expect(acs.status).toBe(302);
    expect(String(acs.headers.location)).toContain('/login?sso_error=sso_off');
    expect(String(acs.headers['set-cookie'] ?? '')).not.toContain('sham_session');
  });

  it('PUT without a reason is refused; a System Admin saves it and the secrets are never returned', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const noReason = await api.call('put', '/settings/sso', { ...writable(got.body), enabled: true, reason: '' },
      { 'If-Match': `"${got.body.version}"` });
    expect(noReason.status).toBe(422);
    // Package 10 gate: save off, recorded test pass, then enable.
    const offSave = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: false, tenant_id: TENANT, oidc_enabled: false, saml_enabled: false,
      jit_provision: true, allowed_domains: [], oidc_client_id: CLIENT,
      oidc_scopes: 'openid profile email offline_access', client_secret: 'test-oidc-secret-0123456789',
      reason: 'sso settings test (off)',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(offSave.status).toBe(200);
    const refused = await api.call('put', '/settings/sso', {
      ...writable(offSave.body), enabled: true, oidc_enabled: true, reason: 'sso enable without test',
    }, { 'If-Match': `"${offSave.body.version}"` });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('activation refused');
    await seedSsoTest('oidc');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(offSave.body), enabled: true, oidc_enabled: true, saml_enabled: false,
      reason: 'sso settings test',
    }, { 'If-Match': `"${offSave.body.version}"` });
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
    const offSave = await api.call('put', '/settings/sso', {
      ...writable(got2.body), enabled: false, oidc_enabled: false, saml_enabled: false, saml_idp_metadata_xml: metadataXml,
      saml_entity_id: 'https://sp.example.invalid/api/v1/auth/sso/saml',
      saml_acs_url: 'https://sp.example.invalid/api/v1/auth/sso/saml/acs',
      saml_group_sync_enabled: true,
      saml_group_mapping: [{ idp_group: 'Engineering', local_group: 'Site Engineers' }],
      saml_jit_enabled: true, reason: 'saml metadata import test (off)',
    }, { 'If-Match': `"${got2.body.version}"` });
    expect(offSave.status).toBe(200);
    await seedSsoTest('saml');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(offSave.body), enabled: true, saml_enabled: true,
      reason: 'saml metadata import test',
    }, { 'If-Match': `"${offSave.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.saml_enabled).toBe(true);
    expect(saved.body.saml_idp_entity_id).toBe('https://idp.example.invalid/metadata');
    expect(saved.body.saml_idp_sso_url).toBe('https://idp.example.invalid/sso');
    expect(saved.body.saml_idp_cert_set).toBe(true);
    expect(saved.body).not.toHaveProperty('saml_idp_cert');
    const tested = await api.call('post', '/settings/sso/test-connection', { provider: 'saml' });
    expect(tested.status).toBe(200);
    // The fixture IdP host does not resolve: the live endpoint probe honestly fails
    // before activation instead of calling complete-but-unreachable settings ok.
    expect(tested.body.ok).toBe(false);
    expect(tested.body.code).toBe('idp_unreachable');
    const login = await request(app.getHttpServer()).get(`${API}/auth/sso/saml/sign-in`).redirects(0);
    expect(login.status, JSON.stringify(login.body)).toBe(302);
    expect(String(login.headers.location)).toContain('https://idp.example.invalid/sso?SAMLRequest=');
    const pub = await request(app.getHttpServer()).get(`${API}/settings/sso/public`);
    expect(pub.body.saml_enabled).toBe(true);
    expect(pub.body.saml_login_url).toBe('/api/v1/auth/sso/saml/sign-in');
  });

  it('SCIM Groups create / read / patch / deactivate (9632)', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'sso scim groups test',
    });
    expect(saved.status).toBe(200);

    const email = `scim.group.${TAG}@example.test`;
    const user = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`).set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: `ext-sso-user-${TAG}`, userName: email, displayName: 'Group Member', active: true, emails: [{ value: email, primary: true }] })
      .expect(201);
    // The Entra form: members are [{ value: "<user resource id>" }], and the group is
    // then addressed by the id this service returned for it.
    const userId = user.body.id as string;
    expect(userId).toBeTruthy();

    const ext = `ext-sso-group-${TAG}`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Groups`).set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: ext, displayName: 'SSO Test Group', active: true, members: [{ value: userId }] });
    expect(created.status).toBe(201);
    expect(created.body.displayName).toBe('SSO Test Group');
    expect(created.body.members).toEqual([{ value: userId }]);

    const read = await request(app.getHttpServer()).get(`${API}/scim/v2/Groups/${created.body.id}`).set('Authorization', `Bearer ${SECRET}`);
    expect(read.status).toBe(200);
    expect(read.body.externalId).toBe(ext);

    const patched = await request(app.getHttpServer()).patch(`${API}/scim/v2/Groups/${created.body.id}`).set('Authorization', `Bearer ${SECRET}`)
      .send({ Operations: [{ op: 'Remove', path: `members[value eq "${userId}"]` }] });
    expect(patched.status).toBe(200);
    expect(patched.body.members).toEqual([]);

    const deactivated = await request(app.getHttpServer()).delete(`${API}/scim/v2/Groups/${created.body.id}`).set('Authorization', `Bearer ${SECRET}`);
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
    const offSave = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: false, oidc_enabled: false, saml_enabled: false, ldap_enabled: false, ldap_bind_mode: 'search',
      ldap_url: 'ldaps://dc.example.invalid', ldap_base_dn: 'DC=example,DC=com',
      ldap_user_filter: '(sAMAccountName={username})', ldap_bind_dn: '',
      reason: 'ldap sign-in test (off)',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(offSave.status).toBe(200);
    await seedSsoTest('ldap');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(offSave.body), enabled: true, ldap_enabled: true,
      reason: 'ldap sign-in test',
    }, { 'If-Match': `"${offSave.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.ldap_enabled).toBe(true);
    expect(saved.body.ldap_bind_mode).toBe('search');

    const login = await request(app.getHttpServer()).post(`${API}/auth/sso/ldap/sign-in`)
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

  it('incomplete activation is refused naming the exact missing field (batch D)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const noTenant = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: true, oidc_enabled: true, tenant_id: '', reason: 'oidc incomplete test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(noTenant.status).toBe(422);
    expect(JSON.stringify(noTenant.body)).toContain('activation refused');
    await seedSsoTest('oidc');
    const expired = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: true, oidc_enabled: true, tenant_id: TENANT,
      oidc_client_secret_expires_at: '2020-01-01', reason: 'oidc expired secret test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(expired.status).toBe(422);
    expect(JSON.stringify(expired.body)).toContain('/oidc_client_secret_expires_at');
  });

  it('SCIM test/verify probes the real doors and records the result (batch D, #3895)', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'scim test verify',
    });
    expect(saved.status).toBe(200);
    const tested = await api.call('post', '/settings/sso/test-connection', { provider: 'scim' });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(true);
    expect(tested.body.code).toBe('ok');
    expect(tested.body.checks).toEqual({ enabled: true, has_secret: true, token_valid: true, endpoint_ok: true });
    expect(tested.body.checked_at).toBeTruthy();
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);
    const discovery = await request(app.getHttpServer()).get(`${API}/scim/v2/ServiceProviderConfig`)
      .set('Authorization', `Bearer ${SECRET}`);
    expect(discovery.status).toBe(200);
    expect(discovery.body.patch.supported).toBe(true);
    const types = await request(app.getHttpServer()).get(`${API}/scim/v2/ResourceTypes`)
      .set('Authorization', `Bearer ${SECRET}`);
    expect(types.body.totalResults).toBe(2);
    const noAuth = await request(app.getHttpServer()).get(`${API}/scim/v2/ServiceProviderConfig`);
    expect(noAuth.status).toBe(401);
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'sso_test_connection'");
    expect(audit.rows[0].n).toBeGreaterThan(0);
  });

  it('SCIM deprovisioning disables the account and revokes its sessions (8109 + batch D)', async () => {
    const email = `scim.deprov.${TAG}@example.test`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: `ext-deprov-${TAG}`, userName: email, displayName: 'Deprov User', active: true, emails: [{ value: email, primary: true }] });
    expect(created.status).toBe(201);
    const user = await db.query('SELECT id, status FROM users WHERE lower(email) = $1', [email]);
    expect(user.rows[0]).toBeTruthy();
    await db.query(
      `INSERT INTO user_sessions (user_id, token_hash, csrf_token, expires_at)
       VALUES ($1, $2, 'test-csrf', now() + interval '1 hour')`,
      [user.rows[0].id, `deprov-${TAG}`]).catch(() => undefined);
    const patched = await request(app.getHttpServer()).patch(`${API}/scim/v2/Users/ext-deprov-${TAG}`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ Operations: [{ op: 'Replace', path: 'active', value: false }] });
    expect(patched.status).toBe(200);
    const after = await db.query('SELECT status FROM users WHERE id = $1', [user.rows[0].id]);
    expect(after.rows[0].status).toBe('disabled');
    const live = await db.query(
      'SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1 AND revoked_at IS NULL', [user.rows[0].id]);
    expect(live.rows[0].n).toBe(0);
  });

  it('front-channel logout needs this tenant issuer and revokes by sid (batch D)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    expect(got.body.callback_paths.oidc_logout).toBe('/api/v1/auth/sso/oidc/sign-out');
    expect(got.body.callback_paths.saml_slo).toBe('/api/v1/auth/sso/saml/slo');
    const wrongIss = await request(app.getHttpServer())
      .get(`${API}/auth/sso/oidc/sign-out?iss=${encodeURIComponent('https://login.microsoftonline.com/other/v2.0')}&sid=abc`);
    expect(wrongIss.status).toBe(200);
    expect(wrongIss.body.ok).toBe(false);
    const rpLogoutAnon = await request(app.getHttpServer()).get(`${API}/auth/sso/oidc/rp-logout`).redirects(0);
    expect(rpLogoutAnon.status).toBe(401);
    const unsignedSlo = await request(app.getHttpServer()).post(`${API}/auth/sso/saml/slo`)
      .type('form').send({ SAMLRequest: Buffer.from('<x/>').toString('base64') });
    expect(unsignedSlo.status).toBe(403);
  });


  it('generic OIDC issuer and LDAP CA certificate save sealed, clear, and refuse unsafe issuers', async () => {
    const { api } = await adminApi(app, db);
    const dir = mkdtempSync(join(tmpdir(), 'ldap-ca-test-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test-ca.example.invalid', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
    const ca = readFileSync(join(dir, 'c.pem'), 'utf8').trim();
    rmSync(dir, { recursive: true, force: true });
    const got = await api.call('get', '/settings/sso');
    const unsafe = await api.call('put', '/settings/sso', {
      ...writable(got.body), oidc_issuer_url: 'https://127.0.0.1/realms/main', reason: 'unsafe issuer test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(unsafe.status).toBe(422);
    const got2 = await api.call('get', '/settings/sso');
    const offSave = await api.call('put', '/settings/sso', {
      ...writable(got2.body), enabled: false, oidc_enabled: false, saml_enabled: false, ldap_enabled: false, tenant_id: '',
      oidc_issuer_url: 'https://idp.example.invalid/realms/main', oidc_client_id: 'generic-client',
      client_secret: 'test-generic-secret-0123456789', ldap_ca_certificate: ca,
      reason: 'generic oidc and ldap ca test (off)',
    }, { 'If-Match': `"${got2.body.version}"` });
    expect(offSave.status).toBe(200);
    await seedSsoTest('oidc');
    const saved = await api.call('put', '/settings/sso', {
      ...writable(got2.body), tenant_id: '', enabled: true, oidc_enabled: true, saml_enabled: false, ldap_enabled: false,
      oidc_issuer_url: 'https://idp.example.invalid/realms/main', oidc_client_id: 'generic-client',
      reason: 'generic oidc and ldap ca test',
    }, { 'If-Match': `"${offSave.body.version}"` });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.oidc_issuer_url).toBe('https://idp.example.invalid/realms/main');
    expect(saved.body.ldap_ca_certificate_set).toBe(true);
    expect(saved.body).not.toHaveProperty('ldap_ca_certificate');
    const read = await api.call('get', '/settings/sso');
    expect(read.body.ldap_ca_certificate_set).toBe(true);
    expect(read.body.ldap_ca_certificate_expires_at).toBeTruthy();
    expect(JSON.stringify(read.body)).not.toContain('BEGIN CERTIFICATE');
    await seedSsoTest('oidc', { oidc_issuer_url: '', tenant_id: TENANT });
    const cleared = await api.call('put', '/settings/sso', {
      ...writable(read.body), clear_ldap_ca_certificate: true, oidc_issuer_url: '',
      tenant_id: TENANT, reason: 'clear ldap ca test',
    }, { 'If-Match': `"${read.body.version}"` });
    expect(cleared.status).toBe(200);
    expect(cleared.body.ldap_ca_certificate_set).toBe(false);
    expect(cleared.body.oidc_issuer_url).toBe('');
  });

  it('the test verifies saved data before activation, and the settings read is admin-only', async () => {
    const { api } = await adminApi(app, db);
    // SCIM off with a stored token: the whole check (token + endpoint counts) passes before
    // activation, like the other carriers; the inbound doors themselves stay shut while off.
    const off = await api.call('put', '/settings/integrations/external/scim', {
      enabled: false, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'scim test before activation',
    });
    expect(off.status).toBe(200);
    const tested = await api.call('post', '/settings/sso/test-connection', { provider: 'scim' });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(true);
    expect(tested.body.code).toBe('ok');
    expect(tested.body.checks).toEqual({ enabled: false, has_secret: true, token_valid: true, endpoint_ok: true });
    expect(tested.body.detail).toContain('still off');
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);
    // Restore SCIM on for any later suite sharing this database.
    const on = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'scim restore after test',
    });
    expect(on.status).toBe(200);
    // The settings state names the tenant, client id and LDAP bind DN: no anonymous read.
    const anon = await request(app.getHttpServer()).get(`${API}/settings/sso`);
    expect(anon.status).toBe(401);
  });

  it('SSO tables are closed by grants and forced RLS (batch D)', async () => {
    const rows = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
        WHERE relname IN ('sso_identities','sso_auth_states','sso_signin_proofs','sso_scim_group_links',
                          'sso_oidc_group_links','sso_saml_group_links','sso_ldap_group_links','sso_used_assertions')`);
    expect(rows.rows).toHaveLength(8);
    for (const r of rows.rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
  });

  it('no SSO door signs a System Admin in or links one (ARCH46-23)', async () => {
    const rows = await db.query(
      `SELECT proname, prosrc FROM pg_proc WHERE proname IN ('sso_identity_provision', 'auth_session_create_sso')`);
    expect(rows.rows).toHaveLength(2);
    for (const r of rows.rows) {
      expect(r.prosrc).toContain('app_user_is_system_admin');
      expect(r.prosrc).toContain('is_break_glass');
    }
  });

  it('the public door names nothing of a carrier that is off (9632)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const off = await api.call('put', '/settings/sso', {
      ...writable(got.body), enabled: false, oidc_enabled: false, saml_enabled: false, ldap_enabled: false,
      saml_button_text_en: 'Custom SAML button', reason: 'public door leak test',
    }, { 'If-Match': `"${got.body.version}"` });
    expect(off.status).toBe(200);
    const pub = await request(app.getHttpServer()).get(`${API}/settings/sso/public`);
    expect(pub.status).toBe(200);
    expect(pub.body.oidc_enabled).toBe(false);
    expect(pub.body.saml_enabled).toBe(false);
    expect(pub.body.ldap_enabled).toBe(false);
    expect(pub.body).not.toHaveProperty('saml_available');
    expect(pub.body.saml_login_url).toBeNull();
    expect(pub.body.saml_button_text_en).toBeNull();
    expect(pub.body.saml_button_text_ar).toBeNull();
    expect(JSON.stringify(pub.body)).not.toContain('Custom SAML button');
  });

  it('DELETE removes the whole configuration, nothing revives, and a second delete is refused (9632)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    expect(got.body.is_set).toBe(true);
    const noReason = await api.call('delete', '/settings/sso', { reason: '' },
      { 'If-Match': `"${got.body.version}"` });
    expect(noReason.status).toBe(422);
    const deleted = await api.call('delete', '/settings/sso', { reason: 'delete whole sso configuration' },
      { 'If-Match': `"${got.body.version}"` });
    expect(deleted.status).toBe(200);
    expect(deleted.body.is_set).toBe(false);
    expect(deleted.body.version).toBe(0);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.oidc_enabled).toBe(false);
    expect(deleted.body.saml_enabled).toBe(false);
    expect(deleted.body.ldap_enabled).toBe(false);
    expect(deleted.body.tenant_id).toBe('');
    expect(deleted.body.client_secret_set).toBe(false);
    expect(deleted.body.saml_idp_cert_set).toBe(false);
    expect(deleted.body.ldap_bind_password_set).toBe(false);
    const again = await api.call('get', '/settings/sso');
    expect(again.body.is_set).toBe(false);
    expect(again.body.client_secret_set).toBe(false);
    const row = await db.query("SELECT count(*)::int AS n FROM settings WHERE key = 'security.m365_sso'");
    expect(row.rows[0].n).toBe(0);
    const audit = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'sso_settings_delete'");
    expect(audit.rows[0].n).toBeGreaterThan(0);
    const second = await api.call('delete', '/settings/sso', { reason: 'delete again' },
      { 'If-Match': `"${again.body.version}"` });
    expect(second.status).toBe(409);
  });

  it('RADIUS/TACACS+ AAA: off by default, allowlist + sealed secret, recorded-test gate, complete delete (package 57)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso/aaa');
    expect(got.status).toBe(200);
    expect(got.body.radius).toMatchObject({ enabled: false, port: 1812, has_secret: false });
    expect(got.body.tacacs).toMatchObject({ enabled: false, port: 49, has_secret: false });
    expect(got.body.catalog).toMatchObject({ kind: 'aaa' });
    expect(JSON.stringify(got.body)).not.toContain('secret_enc');
    // Enabling without an allowlisted host + recorded test is refused.
    const refused = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: true, host: '10.0.0.10', port: 1812,
      allowlist: [], secret: 'aaa-shared-secret-1', reason: 'aaa gate test',
    });
    expect(refused.status).toBe(422);
    // Save off with allowlist + sealed secret; the secret is never returned.
    const saved = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: false, host: '10.0.0.10', port: 1812,
      allowlist: ['10.0.0.10'], secret: 'aaa-shared-secret-1', reason: 'aaa save off',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.radius).toMatchObject({ enabled: false, host: '10.0.0.10', has_secret: true });
    expect(JSON.stringify(saved.body)).not.toContain('aaa-shared-secret-1');
    // Enabling still refused: no recorded test pass for this fingerprint.
    const refused2 = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: true, host: '10.0.0.10', port: 1812,
      allowlist: ['10.0.0.10'], reason: 'aaa enable without test',
    });
    expect(refused2.status).toBe(422);
    expect(JSON.stringify(refused2.body)).toContain('activation refused');
    // Test against the unreachable host records a failure, never the secret.
    const tested = await api.call('post', '/settings/sso/aaa/test', {
      protocol: 'radius', username: 'noc.ops', password: 'test-pass-1', reason: 'aaa test',
    });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(false);
    expect(tested.body.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(tested.body)).not.toContain('aaa-shared-secret-1');
    // Seed the recorded pass for the exact fingerprint, then enable works.
    const { createHash } = await import('node:crypto');
    const row = await db.query("SELECT value->'radius' AS r FROM settings WHERE key = 'security.aaa'");
    const env = row.rows[0].r.secret_enc as string;
    const gate = { p: 'radius', h: '10.0.0.10', port: 1812, s: true,
      d: createHash('sha256').update(env).digest('hex') };
    const fingerprint = createHash('sha256').update(JSON.stringify(gate)).digest('hex');
    expect(fingerprint).toBe(tested.body.fingerprint);
    await db.query(
      `UPDATE settings SET value = jsonb_set(value, '{radius}',
         jsonb_build_object('fingerprint', $1::text, 'ok', true,
           'at', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
       WHERE key = 'security.sso.test'`, [fingerprint]);
    const enabled = await api.call('put', '/settings/sso/aaa', {
      protocol: 'radius', enabled: true, host: '10.0.0.10', port: 1812,
      allowlist: ['10.0.0.10'], reason: 'aaa enable after test',
    });
    expect(enabled.status).toBe(200);
    expect(enabled.body.radius.enabled).toBe(true);
    // Complete delete removes config, secret and recorded test.
    const deleted = await api.call('delete', '/settings/sso/aaa', {
      protocol: 'radius', reason: 'aaa delete test',
    });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const after = await api.call('get', '/settings/sso/aaa');
    expect(after.body.radius).toMatchObject({ enabled: false, host: '', has_secret: false });
    const rec = await db.query(
      "SELECT value->'radius' AS r FROM settings WHERE key = 'security.sso.test'");
    expect(rec.rows[0]?.r ?? null).toBeNull();
  });
});
