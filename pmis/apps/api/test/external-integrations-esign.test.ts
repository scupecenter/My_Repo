import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/**
 * E-signature provider auth + test-send (migration 12311): provider fields, OAuth modes, test runs.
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

async function saveEsign(api: Api, config: Record<string, unknown>, secret: string | undefined = SECRET) {
  return api.call('put', '/settings/integrations/external/esign', {
    enabled: true, config, ...(secret === undefined ? {} : { secret }), reason,
  });
}

describe('e-sign provider auth + test-send (12311)', () => {
  it('off refuses test-send; a viewer cannot test-send but can read the runs; OAuth modes need their fields; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('put', '/settings/integrations/external/esign',
      { enabled: false, config: {}, reason })).status).toBe(200);
    expect((await api.call('post', '/integrations/esign/test-send', { reason })).status).toBe(403);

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
});
