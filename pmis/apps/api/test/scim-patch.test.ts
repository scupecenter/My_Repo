import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  adminApi, API, externalIntegrationsLock, releaseExternalIntegrationsLock,
  releaseSsoSettingsLock, resetExternalIntegrations, ssoSettingsLock, startApp, superDb,
} from './helpers';

/** Migration 8109: SCIM PATCH deprovision/reactivate (the Entra form) and the M365 preset seeded off. */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
let lockHeld = false;
let ssoLock: Pg;
let ssoLockHeld = false;
let appStarted = false;
let dbStarted = false;
// Serialise on the external-integrations and SSO-settings advisory locks and reset
// every kind on entry and exit: the suites share the global kind settings and the
// security.m365_sso row on one test database.
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  lockHeld = true;
  ssoLock = await ssoSettingsLock();
  ssoLockHeld = true;
  app = await startApp();
  appStarted = true;
  db = await superDb();
  dbStarted = true;
  const { api } = await adminApi(app, db);
  await resetExternalIntegrations(api, 'scim patch test');
}, 600_000);
afterAll(async () => {
  try {
    if (appStarted && dbStarted) {
      const { api } = await adminApi(app, db);
      await resetExternalIntegrations(api, 'scim patch test');
    }
  } finally {
    if (appStarted) await app.close();
    if (dbStarted) await db.end();
    if (ssoLockHeld) await releaseSsoSettingsLock(ssoLock);
    if (lockHeld) await releaseExternalIntegrationsLock(lock);
  }
});

const SECRET = 'test-scim-patch-secret-0123456789';
const TAG = `${Date.now()}`;

describe('SCIM PATCH and M365 preset (8109)', () => {
  it('the M365 preset is seeded disabled with no tenant', async () => {
    const row = await db.query("SELECT value FROM settings WHERE key = 'security.m365_sso'");
    expect(row.rows[0].value.enabled).toBe(false);
    expect(row.rows[0].value.tenant_id).toBe('');
    expect(row.rows[0].value.scim_enabled).toBe(false);
  });

  it('PATCH active=false deprovisions and PATCH active=true reactivates as pending', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason: 'scim patch test',
    });
    expect(saved.status).toBe(200);

    const email = `scim.patch.${TAG}@example.test`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: `ext-patch-${TAG}`, userName: email, displayName: 'Patch Person', active: true, emails: [{ value: email, primary: true }] });
    expect(created.status).toBe(201);

    const off = await request(app.getHttpServer()).patch(`${API}/scim/v2/Users/ext-patch-${TAG}`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'active', value: false }] });
    expect(off.status).toBe(200);
    expect(off.body.active).toBe(false);
    let row = await db.query('SELECT status::text AS status FROM users WHERE email = $1', [email]);
    expect(row.rows[0].status).toBe('disabled');

    const on = await request(app.getHttpServer()).patch(`${API}/scim/v2/Users/ext-patch-${TAG}`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ Operations: [{ op: 'replace', value: { active: true, displayName: 'Patch Person Back' } }] });
    expect(on.status).toBe(200);
    expect(on.body.active).toBe(true);
    expect(on.body.displayName).toBe('Patch Person Back');
    row = await db.query('SELECT status::text AS status FROM users WHERE email = $1', [email]);
    expect(row.rows[0].status).toBe('pending_assignment');

    const noToken = await request(app.getHttpServer()).patch(`${API}/scim/v2/Users/ext-patch-${TAG}`)
      .send({ Operations: [{ op: 'replace', path: 'active', value: false }] });
    expect(noToken.status).toBe(401);
  });
});
