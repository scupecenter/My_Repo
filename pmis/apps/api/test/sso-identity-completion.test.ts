import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adminApi, API, beginAs, makeUser, releaseSsoSettingsLock, ssoSettingsLock, startSsoApp, superDbSso } from './helpers';

/**
 * Migration 9633: the seven unique items of #853/#3600 in the one SSO stack - multiple SAML IdPs,
 * Enforce SSO, admin-consent linking, the Identity page, the Microsoft 365 preset door, the
 * integration doors gate and the email_in_drafts RLS policy.
 */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
beforeAll(async () => {
  lock = await ssoSettingsLock();
  app = await startSsoApp();
  db = await superDbSso();
});
afterAll(async () => {
  // Leave the shared SSO row seeded-off for the settings suite, whichever runs first.
  await db.query("UPDATE ext_integration_settings SET enabled = false, secret_enc = NULL WHERE kind = 'scim'").catch(() => undefined);
  await db.query(`INSERT INTO settings (key, value, description, updated_at)
    VALUES ('security.m365_sso', '{"enabled": false, "tenant_id": "", "issuer_template": "https://login.microsoftonline.com/{tenant}/v2.0", "oidc_enabled": false, "saml_enabled": false, "scim_enabled": false, "jit_provision": false, "allowed_domains": []}'::jsonb,
      'Microsoft 365 / Entra ID preset for SSO (OIDC/SAML) and SCIM provisioning. Off by default.', now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`).catch(() => undefined);
  await app.close();
  await db.end();
  await releaseSsoSettingsLock(lock);
});

const TAG = `${Date.now()}`;
const REASON = 'identity completion test';

function testCert(): string {
  const dir = mkdtempSync(join(tmpdir(), 'saml-idp-test-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-subj', '/CN=test-idp.example.invalid', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')],
  { stdio: 'ignore' });
  const cert = readFileSync(join(dir, 'c.pem'), 'utf8').trim();
  rmSync(dir, { recursive: true, force: true });
  return cert;
}

const idpBody = (n: number, cert: string) => ({
  label: `IdP ${n} ${TAG}`,
  entity_id: `https://idp${n}-${TAG}.example.invalid/metadata`,
  sso_url: `https://idp${n}-${TAG}.example.invalid/sso`,
  slo_url: `https://idp${n}-${TAG}.example.invalid/slo`,
  certificate: cert,
  nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  email_attribute: 'email', display_name_attribute: 'displayName', groups_attribute: 'groups',
  jit_provision: true, enforce_sso: n === 1, allowed_domains: ['example.test'], enabled: true,
  reason: REASON,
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

/** Package 10 gate: create the IdP off, seed its recorded test pass, enable. */
const createEnabledIdp = async (api: { call: (m: string, u: string, b?: unknown, h?: Record<string, string>) => Promise<{ status: number; body: Record<string, unknown> }> }, n: number, cert: string) => {
  const created = await api.call('put', '/settings/integrations/saml/idps/new', { ...idpBody(n, cert), enabled: false });
  expect(created.status).toBe(200);
  const { createHash } = await import('node:crypto');
  const row = await db.query('SELECT sso_url, entity_id, cert_enc FROM saml_idps WHERE id = $1', [created.body.id]);
  const r = row.rows[0];
  const gate = { p: 'saml', e: String(r.sso_url).toLowerCase(), c: r.entity_id,
    s: Boolean(r.cert_enc), d: r.cert_enc ? createHash('sha256').update(String(r.cert_enc)).digest('hex') : '' };
  const fingerprint = createHash('sha256').update(JSON.stringify(gate)).digest('hex');
  const rec = { fingerprint, ok: true, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at)
     VALUES ('security.sso.test', $1::jsonb, 'Packages 10/57 recorded tests (test seed).', now())
     ON CONFLICT (key) DO UPDATE SET value = settings.value || $1::jsonb`,
    [JSON.stringify({ saml: rec })]);
  const { certificate: _cert, ...rest } = idpBody(n, cert);
  const enabled = await api.call('put', `/settings/integrations/saml/idps/${created.body.id}`,
    { ...rest, enabled: true }, { 'If-Match': `"${created.body.version}"` });
  expect(enabled.status).toBe(200);
  return enabled;
};

describe('SSO identity completion (9633)', () => {
  it('multiple SAML IdPs: create two, list them, public providers, per-IdP login, delete guard', async () => {
    const { api } = await adminApi(app, db);
    const cert = testCert();
    const one = await createEnabledIdp(api, 1, cert);
    expect(one.status).toBe(200);
    expect(one.body.cert_set).toBe(true);
    expect(one.body).not.toHaveProperty('certificate');
    expect(one.body.linked_users).toBe(0);
    const two = await createEnabledIdp(api, 2, cert);
    expect(two.status).toBe(200);
    const overview = await api.call('get', '/settings/integrations/saml');
    expect(overview.status).toBe(200);
    const mine = (overview.body.items as Array<Record<string, unknown>>)
      .filter((i) => String(i.label).includes(TAG));
    expect(mine).toHaveLength(2);
    // Turn SAML on through the SP door (an enabled IdP satisfies the enablement guard).
    const sp = await api.call('put', '/settings/integrations/saml/sp', {
      entity_id: 'https://sp.example.invalid/api/v1/auth/sso/saml',
      acs_url: 'https://sp.example.invalid/api/v1/auth/sso/saml/acs', enabled: true, reason: REASON,
    }, { 'If-Match': `"${overview.body.sp.version}"` });
    expect(sp.status).toBe(200);
    const got = await api.call('get', '/settings/sso');
    const on = await api.call('put', '/settings/sso', {
      enabled: true, tenant_id: got.body.tenant_id, oidc_enabled: false, saml_enabled: true,
      jit_provision: got.body.jit_provision, allowed_domains: got.body.allowed_domains,
      oidc_client_id: got.body.oidc_client_id, oidc_scopes: got.body.oidc_scopes,
      saml_entity_id: got.body.saml_entity_id, saml_idp_sso_url: got.body.saml_idp_sso_url,
      saml_idp_entity_id: got.body.saml_idp_entity_id, saml_nameid_format: got.body.saml_nameid_format,
      reason: REASON,
    }, { 'If-Match': `"${got.body.version}"` });
    expect(on.status).toBe(200);
    const providers = await request(app.getHttpServer()).get(`${API}/auth/saml/providers`);
    expect(providers.status).toBe(200);
    const listed = (providers.body.items as Array<Record<string, unknown>>)
      .filter((i) => String(i.label).includes(TAG));
    expect(listed).toHaveLength(2);
    const login = await request(app.getHttpServer())
      .get(`${API}/auth/saml/sign-in/${one.body.id}`).redirects(0);
    expect(login.status, JSON.stringify(login.body)).toBe(302);
    expect(String(login.headers.location)).toContain(`https://idp1-${TAG}.example.invalid/sso?SAMLRequest=`);
    const pub = await request(app.getHttpServer()).get(`${API}/settings/sso/public`);
    expect(pub.body.saml_providers.length).toBeGreaterThanOrEqual(2);
    // Delete the second IdP; the first stays for the enforce test below.
    const del = await api.call('delete', `/settings/integrations/saml/idps/${two.body.id}`,
      { reason: REASON }, { 'If-Match': `"${two.body.version}"` });
    expect(del.status).toBe(200);
    expect(del.body.deleted).toBe(true);
  });

  it('admin-consent linking: existing account links only after allowance, once; deleted never links', async () => {
    const { api } = await adminApi(app, db);
    const user = await makeUser(db);
    const provision = async (ext: string) => {
      await db.query('BEGIN');
      try {
        await beginAs(db, null, { via: 'job', jobName: 'sso_callback' });
        const r = await db.query(
          'SELECT sso_identity_provision($1, $2, $3, $4, $5) AS r',
          ['oidc', ext, user.email, 'Consent User', false]);
        return r.rows[0].r as Record<string, unknown> | null;
      } finally {
        await db.query('COMMIT');
      }
    };
    // No consent yet: the existing account is not linked.
    expect(await provision(`consent-${TAG}`)).toBeNull();
    const allow = await api.call('put', `/settings/sso/users/${user.id}/link`,
      { provider: 'oidc', allow: true, reason: REASON });
    expect(allow.status).toBe(200);
    expect(allow.body.oidc_link_allowed).toBe(true);
    const again = await api.call('put', `/settings/sso/users/${user.id}/link`,
      { provider: 'oidc', allow: true, reason: REASON });
    expect(again.status).toBe(409);
    const linked = await provision(`consent-${TAG}`);
    expect(linked?.user_id).toBe(user.id);
    // The allowance cleared when the link was made.
    const state = await api.call('get', `/settings/sso/users/${user.id}/link`);
    expect(state.status).toBe(200);
    expect(state.body.oidc_link_allowed).toBe(false);
    expect(state.body.linked).toHaveLength(1);
    // A soft-deleted account is never linked, even with consent.
    const gone = await makeUser(db);
    await db.query("UPDATE users SET deleted_at = now(), status = 'disabled' WHERE id = $1", [gone.id]);
    await db.query('UPDATE users SET saml_link_allowed = true WHERE id = $1', [gone.id]);
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'sso_callback' });
      const r = await db.query(
        'SELECT sso_identity_provision($1, $2, $3, $4, $5) AS r',
        ['saml', `gone-${TAG}`, gone.email, 'Gone User', true]);
      expect(r.rows[0].r).toBeNull();
    } finally {
      await db.query('COMMIT');
    }
  });

  it('Enforce SSO: a linked account gets the same 401 locally; the door names it', async () => {
    const { api } = await adminApi(app, db);
    const user = await makeUser(db);
    await db.query(
      `INSERT INTO sso_identities (user_id, provider, external_id, email, display_name)
       VALUES ($1, 'oidc', $2, $3, 'Enforced User')`, [user.id, `enforce-${TAG}`, user.email]);
    const blocked = await db.query('SELECT sso_local_blocked($1) AS b', [user.id]);
    expect(blocked.rows[0].b).toBe(false);
    const got = await api.call('get', '/settings/sso');
    const on = await api.call('put', '/settings/sso', {
      enabled: true, tenant_id: got.body.tenant_id, oidc_enabled: got.body.oidc_enabled,
      saml_enabled: true, jit_provision: got.body.jit_provision,
      allowed_domains: got.body.allowed_domains, oidc_client_id: got.body.oidc_client_id,
      oidc_scopes: got.body.oidc_scopes, saml_entity_id: got.body.saml_entity_id,
      saml_idp_sso_url: got.body.saml_idp_sso_url, saml_idp_entity_id: got.body.saml_idp_entity_id,
      saml_nameid_format: got.body.saml_nameid_format, enforce_sso: true, reason: REASON,
    }, { 'If-Match': `"${got.body.version}"` });
    expect(on.status).toBe(200);
    expect(on.body.enforce_sso).toBe(true);
    const nowBlocked = await db.query('SELECT sso_local_blocked($1) AS b, saml_local_blocked($1) AS s', [user.id]);
    expect(nowBlocked.rows[0].b).toBe(true);
    expect(nowBlocked.rows[0].s).toBe(true);
    const login = await request(app.getHttpServer()).post(`${API}/auth/local/login`)
      .send({ identifier: user.email, password: user.password });
    expect(login.status).toBe(401);
    // Slice 2: the right password, a wrong password and an unknown identifier answer the
    // identical 401 body (dummy verify; the real password is never checked), an unlinked
    // account still signs in locally, and a reset request is accepted but issues nothing.
    const wrong = await request(app.getHttpServer()).post(`${API}/auth/local/login`)
      .send({ identifier: user.email, password: 'Wrong-Password-123!' });
    const unknown = await request(app.getHttpServer()).post(`${API}/auth/local/login`)
      .send({ identifier: `nobody-${TAG}@example.test`, password: user.password });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    // Identical apart from the per-request request_id correlation field.
    const sansRequestId = (b: Record<string, unknown>) => ({ ...b, request_id: undefined });
    expect(sansRequestId(wrong.body)).toEqual(sansRequestId(login.body));
    expect(sansRequestId(unknown.body)).toEqual(sansRequestId(login.body));
    const unlinked = await makeUser(db);
    const localOk = await request(app.getHttpServer()).post(`${API}/auth/local/login`)
      .send({ identifier: unlinked.email, password: unlinked.password });
    expect(localOk.status).toBe(200);
    const reset = await request(app.getHttpServer()).post(`${API}/auth/local/password-reset/request`)
      .send({ identifier: user.email });
    expect(reset.status).toBe(202);
    // Turn enforcement and SAML back off for the suites that follow.
    const got2 = await api.call('get', '/settings/sso');
    const off = await api.call('put', '/settings/sso', {
      enabled: false, tenant_id: got2.body.tenant_id, oidc_enabled: false, saml_enabled: false,
      jit_provision: got2.body.jit_provision, allowed_domains: got2.body.allowed_domains,
      oidc_client_id: got2.body.oidc_client_id, oidc_scopes: got2.body.oidc_scopes,
      saml_entity_id: got2.body.saml_entity_id, saml_idp_sso_url: got2.body.saml_idp_sso_url,
      saml_idp_entity_id: got2.body.saml_idp_entity_id, saml_nameid_format: got2.body.saml_nameid_format,
      enforce_sso: false, reason: REASON,
    }, { 'If-Match': `"${got2.body.version}"` });
    expect(off.status).toBe(200);
  });

  it('Microsoft 365 preset door merges without clobbering, and the Identity aggregate answers', async () => {
    const { api } = await adminApi(app, db);
    const before = await api.call('get', '/settings/m365-sso');
    expect(before.status).toBe(200);
    expect(before.body.config.issuer_template).toContain('{tenant}');
    const cfg = {
      enabled: true, tenant_id: 'contoso.onmicrosoft.com',
      issuer_template: 'https://login.microsoftonline.com/{tenant}/v2.0',
      oidc_enabled: true, saml_enabled: false, scim_enabled: true,
      jit_provision: false, allowed_domains: ['Contoso.com'],
    };
    const noTag = await api.call('put', '/settings/m365-sso', { config: cfg, reason: REASON });
    expect(noTag.status).toBe(428);
    // Package 10 gate: a client id + sealed secret saved off, recorded test
    // pass for the preset tenant, then the preset may enable OIDC.
    const ssoGot = await api.call('get', '/settings/sso');
    const offSave = await api.call('put', '/settings/sso', {
      enabled: false, tenant_id: 'contoso.onmicrosoft.com', oidc_enabled: false, saml_enabled: false,
      jit_provision: ssoGot.body.jit_provision, allowed_domains: ssoGot.body.allowed_domains,
      oidc_client_id: ssoGot.body.oidc_client_id || 'preset-client',
      oidc_scopes: ssoGot.body.oidc_scopes, client_secret: 'preset-secret-0123456789',
      saml_entity_id: ssoGot.body.saml_entity_id, saml_idp_sso_url: ssoGot.body.saml_idp_sso_url,
      saml_idp_entity_id: ssoGot.body.saml_idp_entity_id, saml_nameid_format: ssoGot.body.saml_nameid_format,
      oidc_issuer_url: '', reason: REASON,
    }, { 'If-Match': `"${ssoGot.body.version}"` });
    expect(offSave.status).toBe(200);
    await seedSsoTest('oidc', { tenant_id: 'contoso.onmicrosoft.com', oidc_issuer_url: '' });
    const before2 = await api.call('get', '/settings/m365-sso');
    const saved = await api.call('put', '/settings/m365-sso', { config: cfg, reason: REASON },
      { 'If-Match': `"${before2.body.version}"` });
    expect(saved.status).toBe(200);
    expect(saved.body.config.allowed_domains).toEqual(['contoso.com']);
    expect(saved.body.config.scim_enabled).toBe(true);
    const same = await api.call('put', '/settings/m365-sso', { config: { ...cfg, allowed_domains: ['contoso.com'] }, reason: REASON },
      { 'If-Match': `"${saved.body.version}"` });
    expect(same.status).toBe(409);
    const identity = await api.call('get', '/settings/sso/identity');
    expect(identity.status).toBe(200);
    expect(identity.body.preset.config.tenant_id).toBe('contoso.onmicrosoft.com');
    expect(identity.body.saml.items.length).toBeGreaterThanOrEqual(1);
    expect(identity.body.scim.endpoint).toBe('/api/v1/scim/v2');
    const audits = await db.query(
      "SELECT count(*)::int AS n FROM audit_log WHERE action = 'm365_sso_update'");
    expect(audits.rows[0].n).toBeGreaterThan(0);
    // Preset back off.
    const cur = await api.call('get', '/settings/m365-sso');
    const off = await api.call('put', '/settings/m365-sso', {
      config: { ...cfg, enabled: false, tenant_id: '', oidc_enabled: false, scim_enabled: false, allowed_domains: [] },
      reason: REASON,
    }, { 'If-Match': `"${cur.body.version}"` });
    expect(off.status).toBe(200);
    expect(off.body.config.enabled).toBe(false);
  });

  it('integration doors gate and email_in_drafts policy (9417 + 9568)', async () => {
    const nil = '00000000-0000-0000-0000-000000000000';
    const run = async (sql: string, args: unknown[]): Promise<string> => {
      await db.query('BEGIN');
      try {
        await beginAs(db, null);
        await db.query(sql, args);
        return 'ok';
      } catch (e) {
        return (e as Error).message;
      } finally {
        await db.query('ROLLBACK');
      }
    };
    const esign = await run('SELECT esign_mark_sent($1::uuid, $2, $3)', [nil, 'x', null]);
    expect(esign).not.toBe('ok');
    expect(esign).not.toMatch(/not_found/);
    const sync = await run('SELECT sync_event_mark($1::uuid, $2, $3)', [nil, 'sent', 'x']);
    expect(sync).not.toBe('ok');
    expect(sync).not.toMatch(/not_found/);
    const pol = await db.query(
      `SELECT c.relforcerowsecurity AS forced,
              (SELECT count(*)::int FROM pg_policies p
                WHERE p.tablename = 'email_in_drafts' AND p.policyname = 'rls_definer') AS policies
         FROM pg_class c WHERE c.relname = 'email_in_drafts'`);
    expect(pol.rows[0].forced).toBe(true);
    expect(pol.rows[0].policies).toBe(1);
    const idps = await db.query(
      `SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'saml_idps'`);
    expect(idps.rows[0].relrowsecurity).toBe(true);
    expect(idps.rows[0].relforcerowsecurity).toBe(true);
  });
});

describe('SSO identity gaps (9634)', () => {
  it('IdP fields: Arabic label, order, first/last attributes, fingerprint and expiry; edit in place', async () => {
    const { api } = await adminApi(app, db);
    const cert = testCert();
    const body = {
      ...idpBody(9, cert), label_ar: 'مزود الاختبار', sort_order: 5,
      first_name_attribute: 'given_name', last_name_attribute: 'family_name', enabled: false,
    };
    const created = await api.call('put', '/settings/integrations/saml/idps/new', body);
    expect(created.status).toBe(200);
    expect(created.body.label_ar).toBe('مزود الاختبار');
    expect(created.body.sort_order).toBe(5);
    expect(created.body.first_name_attribute).toBe('given_name');
    expect(created.body.last_name_attribute).toBe('family_name');
    expect(String(created.body.cert_fingerprint)).toMatch(/^[0-9a-f]{64}$/);
    expect(created.body.cert_expires_at).toBeTruthy();
    // Edit the same row: order and label change, the certificate stays (blank keeps it).
    const edited = await api.call('put', `/settings/integrations/saml/idps/${created.body.id}`, {
      ...body, label: `IdP 9 edited ${TAG}`, sort_order: 1, certificate: undefined,
    }, { 'If-Match': `"${created.body.version}"` });
    expect(edited.status).toBe(200);
    expect(edited.body.id).toBe(created.body.id);
    expect(edited.body.sort_order).toBe(1);
    expect(edited.body.cert_fingerprint).toBe(created.body.cert_fingerprint);
    // Clearing the certificate clears fingerprint and expiry with it.
    const cleared = await api.call('put', `/settings/integrations/saml/idps/${created.body.id}`, {
      ...body, label: `IdP 9 edited ${TAG}`, sort_order: 1, certificate: undefined, clear_cert: true,
    }, { 'If-Match': `"${edited.body.version}"` });
    expect(cleared.status).toBe(200);
    expect(cleared.body.cert_set).toBe(false);
    expect(cleared.body.cert_fingerprint).toBe('');
    expect(cleared.body.cert_expires_at).toBeNull();
    const del = await api.call('delete', `/settings/integrations/saml/idps/${created.body.id}`,
      { reason: REASON }, { 'If-Match': `"${cleared.body.version}"` });
    expect(del.status).toBe(200);
  });

  it('test connection per IdP: a disabled provider is tested from its saved row', async () => {
    const { api } = await adminApi(app, db);
    const cert = testCert();
    const created = await api.call('put', '/settings/integrations/saml/idps/new',
      { ...idpBody(8, cert), enabled: false });
    expect(created.status).toBe(200);
    const tested = await api.call('post',
      `/settings/integrations/saml/idps/${created.body.id}/test-connection`, {});
    expect(tested.status).toBe(200);
    expect(tested.body.provider).toBe('saml');
    expect(tested.body.idp_id).toBe(created.body.id);
    // The .invalid SSO endpoint cannot answer; the certificate facts still report.
    expect(tested.body.ok).toBe(false);
    expect(String(tested.body.cert_fingerprint)).toMatch(/^[0-9a-f]{64}$/);
    expect(tested.body.cert_expires_at).toBeTruthy();
    const missing = await api.call('post',
      '/settings/integrations/saml/idps/00000000-0000-0000-0000-000000000000/test-connection', {});
    expect(missing.status).toBe(404);
    const del = await api.call('delete', `/settings/integrations/saml/idps/${created.body.id}`,
      { reason: REASON }, { 'If-Match': `"${created.body.version}"` });
    expect(del.status).toBe(200);
  });

  it('consent refused for an already-linked account; state doors bind to the IdP', async () => {
    const { api } = await adminApi(app, db);
    const user = await makeUser(db);
    await db.query(
      `INSERT INTO sso_identities (user_id, provider, external_id, email, display_name)
       VALUES ($1, 'oidc', $2, $3, 'Linked User')`, [user.id, `linked-${TAG}`, user.email]);
    const grant = await api.call('put', `/settings/sso/users/${user.id}/link`,
      { provider: 'oidc', allow: true, reason: REASON });
    expect(grant.status).toBe(409);
    const withdraw = await api.call('put', `/settings/sso/users/${user.id}/link`,
      { provider: 'oidc', allow: false, reason: REASON });
    expect(withdraw.status).toBe(200);
    // The sign-in state carries its IdP: create bound, peek names it, consume returns it once.
    const cert = testCert();
    const idp = await createEnabledIdp(api, 7, cert);
    expect(idp.status).toBe(200);
    const stateHash = 'a'.repeat(64);
    await db.query('BEGIN');
    try {
      await beginAs(db, null, { via: 'job', jobName: 'sso_login' });
      await db.query(
        `SELECT sso_state_create_idp($1, 'saml', 'nonce-9634', 'saml', '/', $2::uuid)`,
        [stateHash, idp.body.id]);
      await beginAs(db, null, { via: 'job', jobName: 'sso_callback' });
      const peek = await db.query('SELECT sso_state_peek($1) AS r', [stateHash]);
      expect(peek.rows[0].r.saml_idp_id).toBe(idp.body.id);
      const used = await db.query('SELECT sso_state_consume($1) AS r', [stateHash]);
      expect(used.rows[0].r.saml_idp_id).toBe(idp.body.id);
      const replay = await db.query('SELECT sso_state_consume($1) AS r', [stateHash]);
      expect(replay.rows[0].r).toBeNull();
    } finally {
      await db.query('COMMIT');
    }
    const del = await api.call('delete', `/settings/integrations/saml/idps/${idp.body.id}`,
      { reason: REASON }, { 'If-Match': `"${idp.body.version}"` });
    expect(del.status).toBe(200);
  });
});
