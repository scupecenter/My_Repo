import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** SCIM test/verify (FT-27 audit gap #4, contract 0.15.9628, no migration): the admin test endpoint. */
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

const SECRET = 'test-integration-secret-0123456789';
const TAG = `${Date.now()}`;
const reason = 'scim test/verify test';

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

describe('scim test/verify (9628)', () => {
  it('a viewer cannot test; off reports scim_disabled; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/scim/test', {})).status).toBe(403);

    const off = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(off.status).toBe(200);
    expect(off.body.ok).toBe(false);
    expect(off.body.code).toBe('scim_disabled');
    expect(off.body.checks.enabled).toBe(false);
    expect(off.body.checks.has_secret).toBe(false);
    expect(off.body.users).toBe(0);
    expect(typeof off.body.checked_at).toBe('string');
    expect(JSON.stringify(off.body)).not.toContain(SECRET);
  });

  it('on with a saved token the test passes, counts the provisioned users, and the public endpoint still enforces the same token', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason,
    });
    expect(saved.status).toBe(200);

    const email = `scim-test.${TAG}@example.test`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`)
      .set('Authorization', `Bearer ${SECRET}`)
      .send({ externalId: `ext-test-${TAG}`, userName: email, displayName: 'Scim Test', active: true, emails: [{ value: email, primary: true }] });
    expect(created.status).toBe(201);

    const tested = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(true);
    expect(tested.body.code).toBe('ok');
    expect(tested.body.checks).toEqual({ enabled: true, has_secret: true, token_valid: true, endpoint_ok: true });
    expect(tested.body.users).toBe(1);
    expect(typeof tested.body.message).toBe('string');
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);

    // The public endpoint enforces the same token the test just verified.
    expect((await request(app.getHttpServer()).get(`${API}/scim/v2/Users`)
      .set('Authorization', 'Bearer wrong-token-0123456789')).status).toBe(401);

    // Off again reports scim_disabled.
    const disabled = await api.call('put', '/settings/integrations/external/scim',
      { enabled: false, config: { issuer: 'test-idp' }, reason });
    expect(disabled.status).toBe(200);
    const off = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(off.body.ok).toBe(false);
    expect(off.body.code).toBe('scim_disabled');
  });
});
