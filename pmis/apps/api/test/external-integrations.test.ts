import { createHmac, randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): external integrations off by default, plus releases. */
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
const reason = 'external integrations test';

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function signedPost(path: string, payload: Record<string, unknown>, secret: string | null = SECRET, delivery?: string,
  fresh: { timestamp?: string; nonce?: string } | null = {}) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}${path}`).set('Content-Type', 'application/json');
  if (secret !== null) {
    if (fresh === null) {
      req.set('X-Signature', createHmac('sha256', secret).update(raw).digest('hex'));
    } else {
      // ARCH46-27: fresh timestamp + nonce inside the signature, unique per call unless pinned.
      const ts = fresh.timestamp ?? String(Math.floor(Date.now() / 1000));
      const nonce = fresh.nonce ?? randomBytes(16).toString('hex');
      req.set('X-Sham-Timestamp', ts).set('X-Sham-Nonce', nonce)
        .set('X-Signature', createHmac('sha256', secret).update(`${ts}.${nonce}.`).update(raw).digest('hex'));
    }
  }
  if (delivery) req.set('X-Delivery-Id', delivery);
  return req.send(raw);
}

describe('external integrations and releases (4296)', () => {
  it('settings are off by default; a viewer cannot read or save them; enabling needs a secret', async () => {
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external');
    expect(list.status).toBe(200);
    const items = list.body.items as Record<string, unknown>[];
    expect(items.map((i) => i.kind)).toEqual(['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'google_meet']);
    for (const i of items.filter((x) => x.kind !== 'release')) expect(i.enabled).toBe(false);
    expect(items.find((i) => i.kind === 'release')?.enabled).toBe(true);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external')).status).toBe(403);
    expect((await v.call('put', '/settings/integrations/external/scim',
      { enabled: true, config: {}, secret: SECRET, reason })).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/scim',
      { enabled: true, config: {}, reason })).status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/scim',
      { enabled: true, config: { issuer: 'test-idp' }, secret: SECRET, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
  });

  it('SCIM provisions a pending account, deprovisions it, and lists groups; a bad token is 401', async () => {
    const email = `scim.${TAG}@example.test`;
    const payload = {
      externalId: `ext-${TAG}`, userName: email, displayName: 'Scim Person', active: true,
      emails: [{ value: email, primary: true }],
    };
    const noToken = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`).send(payload);
    expect(noToken.status).toBe(401);

    const created = await request(app.getHttpServer()).post(`${API}/scim/v2/Users`)
      .set('Authorization', `Bearer ${SECRET}`).send(payload);
    expect(created.status).toBe(201);
    expect(created.body.userName).toBe(email);
    expect(created.body.active).toBe(true);
    const row = await db.query('SELECT status::text AS status FROM users WHERE email = $1', [email]);
    expect(row.rows[0].status).toBe('pending_assignment');

    const listed = await request(app.getHttpServer())
      .get(`${API}/scim/v2/Users?filter=${encodeURIComponent(`userName eq "${email}"`)}`)
      .set('Authorization', `Bearer ${SECRET}`);
    expect(listed.status).toBe(200);
    expect(listed.body.totalResults).toBe(1);

    const groups = await request(app.getHttpServer()).get(`${API}/scim/v2/Groups`)
      .set('Authorization', `Bearer ${SECRET}`);
    expect(groups.status).toBe(200);
    expect(Array.isArray(groups.body.Resources)).toBe(true);

    const off = await request(app.getHttpServer()).delete(`${API}/scim/v2/Users/ext-${TAG}`)
      .set('Authorization', `Bearer ${SECRET}`);
    expect(off.status).toBe(200);
    expect(off.body.active).toBe(false);
    const after = await db.query('SELECT status::text AS status FROM users WHERE email = $1', [email]);
    expect(after.rows[0].status).toBe('disabled');
  });

  it('e-signature: off refuses, on creates a draft, a refused provider URL keeps the draft with its error', async () => {
    const { api } = await adminApi(app, db);
    const envelope = {
      subject: `Handover ${TAG}`, document_ref: `doc-${TAG}`,
      signers: [{ name: 'Signer One', email: `signer.${TAG}@example.test` }], reason,
    };
    expect((await api.call('post', '/integrations/esign/envelopes', envelope)).status).toBe(403);

    const saved = await api.call('put', '/settings/integrations/external/esign', {
      enabled: true, config: { provider: 'generic', base_url: 'https://127.0.0.1' }, secret: SECRET, reason,
    });
    expect(saved.status).toBe(200);
    const created = await api.call('post', '/integrations/esign/envelopes', envelope);
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('draft');

    const sent = await api.call('post', `/integrations/esign/envelopes/${created.body.id}/send`, {});
    expect(sent.status).toBe(201);
    expect(sent.body.status).toBe('draft');
    expect(sent.body.last_error as string).toContain('refused');

    expect((await signedPost('/integrations/esign/callback',
      { external_id: `missing-${TAG}`, status: 'completed' }, 'wrong-secret-0123456789')).status).toBe(401);
    expect((await signedPost('/integrations/esign/callback',
      { external_id: `missing-${TAG}`, status: 'completed' })).status).toBe(404);
  });

  it('Jira and ERP two-way sync: links, signed inbound, duplicate, conflict, failed push is recorded', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('put', '/settings/integrations/external/jira', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', project_key: 'OPS', direction: 'two_way' },
      secret: SECRET, reason,
    })).status).toBe(200);
    expect((await api.call('put', '/settings/integrations/external/erp', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ' },
      secret: SECRET, reason,
    })).status).toBe(200);

    const jiraLink = await api.call('post', '/settings/integrations/external/jira/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}`, external_id: `10001-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}`, external_version: '1', reason,
    });
    expect(jiraLink.status).toBe(201);

    const inbound = {
      event_type: 'issue_updated', external_id: `10001-${TAG}`,
      external_version: '2', base_version: '1', payload: { status: 'In Progress' },
    };
    const applied = await signedPost('/integrations/sync/jira/webhook', inbound, SECRET, `del-${TAG}-1`);
    expect(applied.status).toBe(200);
    expect(applied.body.status).toBe('processed');
    const duplicate = await signedPost('/integrations/sync/jira/webhook', inbound, SECRET, `del-${TAG}-1`);
    expect(duplicate.body.duplicate).toBe(true);
    const stale = await signedPost('/integrations/sync/jira/webhook',
      { ...inbound, external_version: '3', base_version: '1' }, SECRET, `del-${TAG}-2`);
    expect(stale.body.status).toBe('conflict');
    expect((await signedPost('/integrations/sync/jira/webhook', inbound,
      'wrong-secret-0123456789', `del-${TAG}-3`)).status).toBe(401);

    // ARCH46-27 replay expiry: the same nonce twice is a replay (409) even with a
    // fresh valid signature; an old timestamp and a legacy body-only signature
    // are refused (401) by default; every refusal and claim is audited.
    const pinned = { nonce: `replay-${TAG}-nonce-0123456789` };
    const replayBody = { ...inbound, external_version: '4', base_version: '2' };
    expect((await signedPost('/integrations/sync/jira/webhook', replayBody, SECRET, `del-${TAG}-4`, pinned)).status).toBe(200);
    expect((await signedPost('/integrations/sync/jira/webhook', replayBody, SECRET, `del-${TAG}-4`, pinned)).status).toBe(409);
    const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
    expect((await signedPost('/integrations/sync/jira/webhook', replayBody, SECRET, `del-${TAG}-5`,
      { timestamp: oldTs })).status).toBe(401);
    expect((await signedPost('/integrations/sync/jira/webhook', replayBody, SECRET, `del-${TAG}-6`, null)).status).toBe(401);
    expect((await signedPost('/integrations/esign/callback',
      { external_id: `missing-${TAG}`, status: 'completed' }, SECRET, undefined, null)).status).toBe(401);
    const audit = await db.query(
      "SELECT action FROM audit_log WHERE entity_type = 'webhook_nonce' AND action IN ('webhook_nonce_claimed', 'webhook_replay_refused', 'webhook_refused')");
    const actions = audit.rows.map((r: { action: string }) => r.action);
    expect(actions).toContain('webhook_nonce_claimed');
    expect(actions).toContain('webhook_replay_refused');
    expect(actions).toContain('webhook_refused');

    const push = await api.call('post',
      `/settings/integrations/external/jira/sync/links/${jiraLink.body.id}/push`,
      { payload: { status: 'Done' }, reason });
    expect(push.status).toBe(201);
    expect(push.body.status).toBe('failed');

    const erpLink = await api.call('post', '/settings/integrations/external/erp/sync/links', {
      entity_type: 'invoice', local_id: `inv-${TAG}`, external_id: `erp-${TAG}`, reason,
    });
    expect(erpLink.status).toBe(201);
    const erpIn = await signedPost('/integrations/sync/erp/webhook', {
      event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: '7',
      payload: { amount: 10 },
    }, SECRET, `del-${TAG}-erp`);
    expect(erpIn.body.status).toBe('processed');
    const links = await api.call('get', '/settings/integrations/external/erp/sync/links');
    expect((links.body.items as Record<string, unknown>[]).some((l) => l.external_id === `erp-${TAG}`)).toBe(true);
  });

  it('release management: create, items, hub, released releases no longer change', async () => {
    const { api } = await adminApi(app, db);
    const created = await api.call('post', '/releases', {
      name: `Wave ${TAG}`, version_label: `v-${TAG}`, status: 'in_progress',
      target_date: '2027-01-31', notes: '', reason,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const withItem = await api.call('post', `/releases/${id}/items`, {
      item_type: 'manual', item_ref: `site-batch-${TAG}`, title: 'Site batch', status: 'included', reason,
    });
    expect(withItem.status).toBe(201);
    expect((withItem.body.items as unknown[]).length).toBe(1);

    const hub = await api.call('get', '/releases/hub');
    expect(hub.status).toBe(200);
    expect(typeof hub.body.open_items).toBe('number');

    const released = await api.call('put', `/releases/${id}`, {
      name: `Wave ${TAG}`, version_label: `v-${TAG}`, status: 'released', notes: '', reason,
    });
    expect(released.status).toBe(200);
    expect(released.body.released_at).toBeTruthy();
    expect((await api.call('post', `/releases/${id}/items`, {
      item_type: 'manual', item_ref: `late-${TAG}`, title: '', status: 'included', reason,
    })).status).toBe(409);
  });
});
