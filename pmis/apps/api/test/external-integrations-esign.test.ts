import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, Api, TEST_TOTP_ENC_KEY } from './helpers';
import { esignActivationProof, integrationEncKeys, ESIGN_ACTIVATION_PROOF_KEY, ESIGN_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';

/**
 * E-signature provider auth + test-send (migration 12314): provider fields, OAuth modes, test runs.
 * The esign setting is shared with external-integrations.test.ts (one throw-away database, files in
 * parallel), so every test saves the exact config it needs first, and afterEach leaves esign disabled
 * again so no test leaves the shared setting enabled behind it.
 */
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
afterEach(async () => {
  const { api } = await adminApi(app, db);
  await api.call('put', '/settings/integrations/external/esign',
    { enabled: false, config: {}, reason: 'e-sign provider auth test cleanup' });
});

const SECRET = 'test-integration-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'e-sign provider auth test';

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}


/** Seeds the fresh-test proof a successful connection test would have left for
 *  the exact config+secret (the test provider URL is refused by SSRF checks). */
async function seedEsignProof(config: Record<string, unknown>, secret: string = SECRET) {
  const key = integrationEncKeys(TEST_TOTP_ENC_KEY)?.[0];
  if (!key) throw new Error('test enc key');
  const proof = esignActivationProof(key, config, secret,
    Date.now() + ESIGN_ACTIVATION_PROOF_TTL_MS);
  await db.query("SET session_replication_role = 'replica'");
  try {
    await db.query(
      `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('esign', false, $1::jsonb)
       ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
      [JSON.stringify({ [ESIGN_ACTIVATION_PROOF_KEY]: proof })]);
  } finally {
    await db.query("SET session_replication_role = 'origin'");
  }
}

async function saveEsign(api: Api, config: Record<string, unknown>, secret: string | undefined = SECRET) {
  await seedEsignProof(config, secret ?? SECRET);
  return api.call('put', '/settings/integrations/external/esign', {
    enabled: true, config, ...(secret === undefined ? {} : { secret }), reason,
  });
}

describe('e-sign provider auth + test-send (12314)', () => {
  it('test-send runs before activation too (off records a failed nothing-configured run, no 403); a viewer cannot test-send but can read the runs; OAuth modes need their fields; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('put', '/settings/integrations/external/esign',
      { enabled: false, config: {}, reason })).status).toBe(200);
    const offTest = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(offTest.status).toBe(201);
    expect(offTest.body.ok).toBe(false);
    expect(offTest.body.enabled).toBe(false);
    expect(offTest.body.error as string).toContain('nothing is configured');
    expect(offTest.body.provider_check.ok).toBeNull();
    const offChecks = offTest.body.trust_checks as Record<string, unknown>[];
    expect(offChecks.find((c) => c.service === 'pades')?.ok).toBe(true);
    expect(offChecks.find((c) => c.service === 'cades')?.ok).toBe(true);

    const v = await viewer();
    expect((await v.call('post', '/integrations/esign/test-send', { reason })).status).toBe(403);
    expect((await v.call('get', '/integrations/esign/tests')).status).toBe(200);

    const base = { provider: 'docusign', base_url: 'https://127.0.0.1' };
    expect((await saveEsign(api, { ...base, esign_auth_mode: 'oauth_jwt' })).status).toBe(422);
    expect((await saveEsign(api, { ...base, esign_auth_mode: 'oauth_jwt', esign_oauth_client_id: 'client-id' })).status).toBe(422);
    expect((await saveEsign(api, {
      ...base, esign_auth_mode: 'oauth_jwt', esign_oauth_client_id: 'client-id',
      esign_oauth_token_url: 'https://127.0.0.1/oauth/token',
    })).status).toBe(422);
    expect((await saveEsign(api, {
      ...base, esign_auth_mode: 'oauth_jwt', esign_oauth_client_id: 'client-id',
      esign_oauth_token_url: 'https://127.0.0.1/oauth/token', esign_oauth_user_id: `user-${TAG}`,
    })).status).toBe(422);
    expect((await saveEsign(api, {
      provider: 'dropbox_sign', base_url: 'https://127.0.0.1', esign_auth_mode: 'oauth_jwt',
      esign_oauth_client_id: 'client-id', esign_oauth_token_url: 'https://127.0.0.1/oauth/token',
      esign_oauth_user_id: `user-${TAG}`, esign_account_id: `acc-${TAG}`,
    })).status).toBe(422);

    const saved = await saveEsign(api, {
      ...base, esign_account_id: `acc-${TAG}`, esign_auth_mode: 'oauth_client_credentials',
      esign_oauth_client_id: 'client-id', esign_oauth_token_url: 'https://127.0.0.1/oauth/token',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
  });

  it('test-send records a failed run for a refused token URL, and the run list shows it without the secret', async () => {
    const { api } = await adminApi(app, db);
    expect((await saveEsign(api, {
      provider: 'docusign', base_url: 'https://127.0.0.1', esign_account_id: `acc-${TAG}`,
      esign_auth_mode: 'oauth_client_credentials', esign_oauth_client_id: 'client-id',
      esign_oauth_token_url: 'https://127.0.0.1/oauth/token',
    })).status).toBe(200);
    const tested = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(tested.status).toBe(201);
    expect(tested.body.provider).toBe('docusign');
    expect(tested.body.auth_mode).toBe('oauth_client_credentials');
    expect(tested.body.ok).toBe(false);
    expect(tested.body.error as string).toContain('refused');
    expect(tested.body.endpoint_host).toBe('127.0.0.1');
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);

    const list = await api.call('get', '/integrations/esign/tests');
    expect(list.status).toBe(200);
    const runs = list.body.items as Record<string, unknown>[];
    expect(runs.some((r) => r.id === tested.body.id && r.ok === false)).toBe(true);
    expect(JSON.stringify(list.body)).not.toContain(SECRET);
  });

  it('JWT mode with an unreadable signing key fails the test-send and sends nothing', async () => {
    const { api } = await adminApi(app, db);
    const saved = await saveEsign(api, {
      provider: 'docusign', base_url: 'https://127.0.0.1', esign_account_id: `acc-${TAG}`,
      esign_auth_mode: 'oauth_jwt', esign_oauth_client_id: 'client-id',
      esign_oauth_token_url: 'https://127.0.0.1/oauth/token', esign_oauth_user_id: `user-${TAG}`,
    }, 'not-a-pem-signing-key-0123456789');
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('not-a-pem-signing-key');

    const tested = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(tested.status).toBe(201);
    expect(tested.body.ok).toBe(false);
    expect(tested.body.error as string).toContain('signing key');

    const after = await api.call('get', '/integrations/esign/envelopes');
    expect(after.status).toBe(200);
    expect((after.body.items as Record<string, unknown>[]).some((e) => e.document_ref === `doc-${TAG}`)).toBe(false);
  });

  it('generic provider without a validation endpoint records that; a refused userinfo URL is recorded failed; send still keeps a refused draft', async () => {
    const { api } = await adminApi(app, db);
    expect((await saveEsign(api, { provider: 'generic', base_url: 'https://127.0.0.1' })).status).toBe(200);
    const noEndpoint = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(noEndpoint.status).toBe(201);
    expect(noEndpoint.body.ok).toBe(false);
    expect(noEndpoint.body.error as string).toContain('no validation endpoint');

    expect((await saveEsign(api, {
      provider: 'generic', base_url: 'https://127.0.0.1', esign_userinfo_url: 'https://127.0.0.1/userinfo',
    })).status).toBe(200);
    const refused = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(refused.status).toBe(201);
    expect(refused.body.ok).toBe(false);
    expect(refused.body.error as string).toContain('refused');

    const envelope = {
      subject: `Handover ${TAG}`, document_ref: `doc-${TAG}`,
      signers: [{ name: 'Signer One', email: `signer.${TAG}@example.test` }], reason,
    };
    const created = await api.call('post', '/integrations/esign/envelopes', envelope);
    expect(created.status).toBe(201);
    expect(created.body.provider).toBe('generic');
    const sent = await api.call('post', `/integrations/esign/envelopes/${created.body.id}/send`, {});
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe('draft');
    expect(sent.body.last_error as string).toContain('refused');
  });

  it('activation gate: require_* without its data and an unreadable PEM are refused; trust-only enables and tests with no provider, before and after activation', async () => {
    const { api } = await adminApi(app, db);
    const put = (enabled: boolean, config: Record<string, unknown>) =>
      api.call('put', '/settings/integrations/external/esign', { enabled, config, reason });
    expect((await put(true, { trust_require_chain: true })).status).toBe(422);
    expect((await put(true, { trust_require_timestamp: true })).status).toBe(422);
    expect((await put(true, { trust_require_ocsp: true, trust_ocsp_url: 'https://127.0.0.1/ocsp' })).status).toBe(422);
    expect((await put(true, { trust_require_crl: true, trust_crl_url: 'https://127.0.0.1/crl' })).status).toBe(422);
    expect((await put(false, {
      trust_ca_pem: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
    })).status).toBe(422);
    // A required timestamp needs the anchor bundle too, so the TSA signer
    // chains to an entered anchor instead of any answering endpoint.
    expect((await put(true, {
      trust_require_timestamp: true, trust_tsa_url: 'https://127.0.0.1/tsa',
    })).status).toBe(422);
    // A provider link without its sealed secret cannot be enabled, and a
    // half-configured provider (base URL, no secret) fails the test even
    // though the trust checks alone would pass.
    expect((await api.call('delete', '/settings/integrations/external/esign', { reason })).status).toBe(200);
    expect((await put(true, { provider: 'generic', base_url: 'https://127.0.1' })).status).toBe(422);
    expect((await put(false, { provider: 'generic', base_url: 'https://127.0.1' })).status).toBe(200);
    const half = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(half.status).toBe(201);
    expect(half.body.ok).toBe(false);
    expect(half.body.provider_check.ok).toBe(false);
    expect(half.body.provider_check.detail as string).toContain('no secret');
    const trustConfig = { trust_ca_pem: `-----BEGIN CERTIFICATE-----
MIIDGzCCAgOgAwIBAgIUK7kW5rjVKaEZmDBiV9W25OPwHkIwDQYJKoZIhvcNAQEL
BQAwHTEbMBkGA1UEAwwSVHJ1c3QgU2VsZi1UZXN0IENBMB4XDTI2MTIxOTE0NTIw
NFoXDTM2MTIxNjE0NTIwNFowHTEbMBkGA1UEAwwSVHJ1c3QgU2VsZi1UZXN0IENB
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnjBk7h1DHUSWGUqYZ7xf
KnI3oXsBSiyLnzIJBEdggaCfU8Rg54Miro8Ga1MyvrE6HjUP0k/2eQmHRocPYYUT
iwJiyTHDgD1zS9Vej4APrIOCoKbuIco8vuA7DsXRNu3C4nqYC4GSIL0q7ySPR8/a
QiNypHEFcM4FqrEuXIVjmqHmITxWTDluf5akHfeasGe+pdDv6iSjrPmpyWN/Fmz5
j8q10huAMIvfW96rTVCo1d3+sQSkyYMc7fDsYr8IOEtvQxvDPkHhIfmPgAZHEbZ9
kN2BCfZ+S2gDtjoGYpOgMQ+02JHIIXyeSc9PZE+/d85v//VPMdNqRbQ9W9ytzjCO
oQIDAQABo1MwUTAdBgNVHQ4EFgQUfv/ib/GmWeTZHqx2+A3B1so0g2YwHwYDVR0j
BBgwFoAUfv/ib/GmWeTZHqx2+A3B1so0g2YwDwYDVR0TAQH/BAUwAwEB/zANBgkq
hkiG9w0BAQsFAAOCAQEAiM6fPVj1fbKtE8VtXtYSgw+Q2yD2p3UVCaSgBvvgH2Ef
7d87Va/cVjPwh8gxRGu/w+ip1XkltZHZ6nBSNBLqFF+KHiZKuuQ1E9Na+1v/jRDJ
oXIf/DaD5SL+k9qVldl2Q0lmiecOrrQQBTMNY7PDCrT3CWn8bzTJ/CGp8BtNUD/u
fgDZWEzXMQmd4qUlRnNbTaURRkpu4jYUSge9S6es5E/wGyElZX6INa2CkzDklI5j
PEJ9nYEQzst8b3s6Pve1k4d11aSoTrl49IIiXuuvmLOa7lafhBy2oeKlJIXBWOxT
Tsax1AulSpK1y+TVBtIu0Ci+PQbSB6AmstB+PQxw9A==
-----END CERTIFICATE-----`, trust_require_chain: true };
    // Pre-activation: entered trust data tests while still off.
    expect((await put(false, trustConfig)).status).toBe(200);
    const before = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(before.status).toBe(201);
    expect(before.body.ok).toBe(true);
    expect(before.body.enabled).toBe(false);
    expect(before.body.provider_check.ok).toBeNull();
    const beforeChecks = before.body.trust_checks as Record<string, unknown>[];
    expect(beforeChecks.find((c) => c.service === 'certificates')?.ok).toBe(true);
    // Trust-only activation: no provider base URL needed.
    const enabled = await put(true, trustConfig);
    expect(enabled.status).toBe(200);
    expect(enabled.body.enabled).toBe(true);
    const after = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(after.status).toBe(201);
    expect(after.body.ok).toBe(true);
    expect(after.body.enabled).toBe(true);
  });

  it('full delete wipes config, secret and adapters with no resurrection', async () => {
    const { api } = await adminApi(app, db);
    expect((await saveEsign(api, { provider: 'generic', base_url: 'https://127.0.0.1' })).status).toBe(200);
    expect((await api.call('put', '/integrations/esign/adapters', {
      scope_kind: 'global', provider: 'generic', enabled: true,
      config: { base_url: 'https://127.0.0.1' }, secret: SECRET, reason,
    })).status).toBe(200);
    const deleted = await api.call('delete', '/settings/integrations/external/esign', { reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    const list = await api.call('get', '/settings/integrations/external');
    const item = (list.body.items as Record<string, unknown>[]).find((i) => i.kind === 'esign');
    expect(item?.enabled).toBe(false);
    expect(item?.has_secret).toBe(false);
    expect(item?.config).toEqual({});
    const adapters = await api.call('get', '/integrations/esign/adapters');
    for (const a of adapters.body.items as Record<string, unknown>[]) {
      expect(a.enabled).toBe(false);
      expect(a.has_secret).toBe(false);
      expect(a.config).toEqual({});
    }
    const tested = await api.call('post', '/integrations/esign/test-send', { reason });
    expect(tested.status).toBe(201);
    expect(tested.body.ok).toBe(false);
    expect(tested.body.error as string).toContain('nothing is configured');
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);
  });
});
