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
    expect(tested.body.checks).toEqual({ enabled: true, has_secret: true, token_valid: true, endpoint_ok: true, fingerprint_match: true });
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

  it('fingerprint is imposed: mismatch fails the test; full delete removes setting, secret and identities', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp', secret_fingerprint: '0000000000000000' }, secret: SECRET, reason,
    });
    expect(saved.status).toBe(200);
    const mismatch = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(mismatch.body.ok).toBe(false);
    expect(mismatch.body.code).toBe('fingerprint_mismatch');
    expect(mismatch.body.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(mismatch.body)).not.toContain(SECRET);

    const fixed = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true, config: { issuer: 'test-idp', secret_fingerprint: mismatch.body.fingerprint }, reason,
    });
    expect(fixed.status).toBe(200);
    const ok = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(ok.body.ok).toBe(true);
    expect(ok.body.checks.fingerprint_match).toBe(true);

    const deleted = await api.call('delete', '/settings/integrations/external/scim', { reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const after = await api.call('post', '/settings/integrations/external/scim/test', {});
    expect(after.body.code).toBe('scim_disabled');
    expect(after.body.fingerprint).toBeNull();
    const list = await api.call('get', '/settings/integrations/external');
    const scim = (list.body.items as { kind: string; enabled: boolean; has_secret: boolean }[])
      .find((i) => i.kind === 'scim');
    expect(scim?.enabled).toBe(false);
    expect(scim?.has_secret).toBe(false);
  });

  it('native doors: filter/page/project/etag, bulk with bulkId member, actual user+group delete', async () => {
    const { api } = await adminApi(app, db);
    const saved = await api.call('put', '/settings/integrations/external/scim', {
      enabled: true,
      config: { issuer: 'test-idp', conflict_policy: 'manual', field_mapping: { costCenterCode: 'cc' } },
      secret: SECRET, reason,
    });
    expect(saved.status).toBe(200);
    const auth = { Authorization: `Bearer ${SECRET}` };
    const email = `scim-native.${TAG}@example.test`;
    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`).set(auth)
      .send({ externalId: `ext-native-${TAG}`, userName: email, displayName: 'Native', active: true,
        title: 'Engineer', cc: 'CC-9', emails: [{ value: email, primary: true }] });
    expect(created.status).toBe(201);
    expect(created.body.costCenterCode).toBe('CC-9');
    expect(created.headers.etag).toBe(created.body.meta.version);

    const list = await request(app.getHttpServer())
      .get(`${API}/scim/v2/Users?filter=${encodeURIComponent('title eq "Engineer"')}&startIndex=1&count=1&attributes=displayName,title`)
      .set(auth);
    expect(list.status).toBe(200);
    expect(list.body.totalResults).toBe(1);
    expect(list.body.Resources[0]).toMatchObject({ displayName: 'Native', title: 'Engineer' });
    expect(list.body.Resources[0]).not.toHaveProperty('emails');

    const got = await request(app.getHttpServer()).get(`${API}/scim/v2/Users/ext-native-${TAG}`).set(auth);
    expect(got.status).toBe(200);
    const etag = got.headers.etag as string;
    expect(etag).toBeTruthy();
    expect((await request(app.getHttpServer()).get(`${API}/scim/v2/Users/ext-native-${TAG}`)
      .set({ ...auth, 'If-None-Match': etag })).status).toBe(304);
    expect((await request(app.getHttpServer()).patch(`${API}/scim/v2/Users/ext-native-${TAG}`)
      .set({ ...auth, 'If-Match': 'W/"stale"' })
      .send({ Operations: [{ op: 'replace', path: 'title', value: 'Lead' }] })).status).toBe(412);

    // Manual conflict: an attrs-only change is refused, not silently applied.
    const conflict = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`).set(auth)
      .send({ externalId: `ext-native-${TAG}`, userName: email, displayName: 'Native', active: true,
        title: 'Changed', cc: 'CC-9', emails: [{ value: email, primary: true }] });
    expect(conflict.status).toBe(409);

    const bulk = await request(app.getHttpServer()).post(`${API}/scim/v2/Bulk`).set(auth).send({
      Operations: [
        { method: 'POST', bulkId: 'u1', path: '/Users', data: {
          externalId: `ext-bulk-${TAG}`, userName: `scim-bulk.${TAG}@example.test`,
          displayName: 'Bulk', active: true,
          emails: [{ value: `scim-bulk.${TAG}@example.test`, primary: true }] } },
        { method: 'POST', bulkId: 'g1', path: '/Groups', data: {
          externalId: `grp-bulk-${TAG}`, displayName: `Bulk Group ${TAG}`,
          members: [{ value: 'bulkId:u1' }] } },
      ],
    });
    expect(bulk.status).toBe(200);
    expect(bulk.body.Operations.map((o: { status: string }) => o.status)).toEqual(['201', '201']);
    const group = await request(app.getHttpServer()).get(`${API}/scim/v2/Groups/grp-bulk-${TAG}`).set(auth);
    expect(group.status).toBe(200);
    expect(group.body.members).toHaveLength(1);
    expect(group.body.meta.version).toBeTruthy();

    expect((await request(app.getHttpServer()).delete(`${API}/scim/v2/Groups/grp-bulk-${TAG}`).set(auth)).status).toBe(204);
    expect((await request(app.getHttpServer()).get(`${API}/scim/v2/Groups/grp-bulk-${TAG}`).set(auth)).status).toBe(404);
    expect((await request(app.getHttpServer()).delete(`${API}/scim/v2/Users/ext-native-${TAG}`).set(auth)).status).toBe(204);
    expect((await request(app.getHttpServer()).get(`${API}/scim/v2/Users/ext-native-${TAG}`).set(auth)).status).toBe(404);
  });
});
