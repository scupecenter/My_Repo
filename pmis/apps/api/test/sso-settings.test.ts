import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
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
});

describe('SSO settings (9632)', () => {
  it('GET returns the off-by-default preset and never returns a secret', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    expect(got.status).toBe(200);
    expect(got.body.enabled).toBe(false);
    expect(got.body.oidc_enabled).toBe(false);
    expect(got.body.saml_enabled).toBe(false);
    expect(got.body.saml_available).toBe(false);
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

  it('SAML metadata is public and the ACS is refused (9632 boundary)', async () => {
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

  it('SAML cannot be turned on (9632 boundary)', async () => {
    const { api } = await adminApi(app, db);
    const got = await api.call('get', '/settings/sso');
    const saved = await api.call('put', '/settings/sso', { ...writable(got.body), saml_enabled: true, reason: 'saml boundary test' },
      { 'If-Match': `"${got.body.version}"` });
    expect(saved.status).toBe(422);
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
});
