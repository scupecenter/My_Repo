import { createHmac, randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser,
  releaseExternalIntegrationsLock, releaseSsoSettingsLock, resetExternalIntegrations,
  ssoSettingsLock, startApp, superDb, Api, TEST_TOTP_ENC_KEY,
} from './helpers';
import { jiraActivationProof, JIRA_ACTIVATION_PROOF_KEY, JIRA_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';
import { integrationEncKeys } from '../src/config/enc-keys';
import { ExternalIntegrationsService } from '../src/integrations/external-integrations.service';

/** FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): external integrations off by default, plus releases. */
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
  await resetExternalIntegrations(api, reason);
}, 600_000);
afterAll(async () => {
  try {
    if (appStarted && dbStarted) {
      const { api } = await adminApi(app, db);
      await resetExternalIntegrations(api, reason);
    }
  } finally {
    if (appStarted) await app.close();
    if (dbStarted) await db.end();
    if (ssoLockHeld) await releaseSsoSettingsLock(ssoLock);
    if (lockHeld) await releaseExternalIntegrationsLock(lock);
  }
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
      const ts = fresh.timestamp ?? String(Math.floor(Date.now() / 1000));
      const nonce = fresh.nonce ?? randomBytes(16).toString('hex');
      req.set('X-Webhook-Timestamp', ts).set('X-Webhook-Nonce', nonce)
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
    expect(items.map((i) => i.kind)).toEqual(['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet', 'sharepoint', 'onedrive']);
    for (const i of items.filter((x) => x.kind !== 'release')) expect(i.enabled).toBe(false);
    expect(items.find((i) => i.kind === 'release')?.enabled).toBe(true);
    // INT-01: EXT_KINDS equals ext_integration_kinds, jira is the stored kind.
    const kinds = await db.query('SELECT kind FROM ext_integration_kinds ORDER BY sort_order');
    expect(kinds.rows.map((r: { kind: string }) => r.kind)).toEqual(items.map((i) => i.kind));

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

  it('Tracker and ERP two-way sync: links, signed inbound, duplicate, conflict, failed push is recorded', async () => {
    const { api } = await adminApi(app, db);
    // Activation needs the proof a successful connection test leaves for this exact connection.
    const proofKey = integrationEncKeys(TEST_TOTP_ENC_KEY)?.[0];
    if (!proofKey) throw new Error('test enc key');
    await db.query('SET session_replication_role = replica');
    try {
      await db.query(
        `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('jira', false, $1::jsonb)
         ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
        [JSON.stringify({ [JIRA_ACTIVATION_PROOF_KEY]: jiraActivationProof(proofKey,
          'https://127.0.0.1', 'OPS', SECRET, Date.now() + JIRA_ACTIVATION_PROOF_TTL_MS) })]);
    } finally {
      await db.query('SET session_replication_role = origin');
    }
    expect((await api.call('put', '/settings/integrations/external/tracker', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', project_key: 'OPS', direction: 'two_way' },
      secret: JSON.stringify({ api_token: SECRET }), reason,
    })).status).toBe(200);
    expect((await api.call('put', '/settings/integrations/external/erp', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ' },
      secret: SECRET, reason,
    })).status).toBe(200);

    const trackerLink = await api.call('post', '/settings/integrations/external/tracker/sync/links', {
      entity_type: 'task', local_id: `task-${TAG}`, external_id: `10001-${TAG}`,
      external_key: `OPS-${TAG.slice(-4)}`, external_version: '1', reason,
    });
    expect(trackerLink.status).toBe(201);

    const inbound = {
      event_type: 'issue_updated', external_id: `10001-${TAG}`,
      external_version: '2', base_version: '1', payload: { status: 'In Progress' },
    };
    const applied = await signedPost('/integrations/sync/tracker/webhook', inbound, SECRET, `del-${TAG}-1`);
    expect(applied.status).toBe(200);
    expect(applied.body.status).toBe('processed');
    const duplicate = await signedPost('/integrations/sync/tracker/webhook', inbound, SECRET, `del-${TAG}-1`);
    expect(duplicate.body.duplicate).toBe(true);
    const stale = await signedPost('/integrations/sync/tracker/webhook',
      { ...inbound, external_version: '3', base_version: '1' }, SECRET, `del-${TAG}-2`);
    expect(stale.body.status).toBe('conflict');
    expect((await signedPost('/integrations/sync/tracker/webhook', inbound,
      'wrong-secret-0123456789', `del-${TAG}-3`)).status).toBe(401);

    // Packages 6/9 replay expiry: same nonce twice is a replay (409); old
    // timestamp and legacy body-only signature refused (401) by default.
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
      `/settings/integrations/external/tracker/sync/links/${trackerLink.body.id}/push`,
      { payload: { status: 'Done' }, reason });
    expect(push.status).toBe(201);
    expect(push.body.status).toBe('failed');

    // Legacy alias (9612): the old `jira` paths still work and normalize to `tracker`.
    // The first save consumed the activation proof; seed a fresh one for the
    // same connection before the legacy save.
    await db.query('SET session_replication_role = replica');
    try {
      await db.query(
        `INSERT INTO ext_integration_settings (kind, enabled, config) VALUES ('jira', false, $1::jsonb)
         ON CONFLICT (kind) DO UPDATE SET config = ext_integration_settings.config || $1::jsonb`,
        [JSON.stringify({ [JIRA_ACTIVATION_PROOF_KEY]: jiraActivationProof(proofKey,
          'https://127.0.0.1', 'OPS', SECRET, Date.now() + JIRA_ACTIVATION_PROOF_TTL_MS) })]);
    } finally {
      await db.query('SET session_replication_role = origin');
    }
    const legacySaved = await api.call('put', '/settings/integrations/external/jira', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', project_key: 'OPS', direction: 'two_way' },
      secret: SECRET, reason,
    });
    expect(legacySaved.status).toBe(200);
    expect(legacySaved.body.kind).toBe('jira');
    // New delivery id alone is not enough: dedup is on the signed bytes, so the legacy call
    // must carry a different body or it is (correctly) a duplicate of the tracker call above.
    const legacy = await signedPost('/integrations/sync/jira/webhook',
      { ...inbound, external_version: '3', base_version: '2' }, SECRET, `del-${TAG}-legacy`);
    expect(legacy.status).toBe(200);
    expect(legacy.body.status).toBe('processed');

    const erpLink = await api.call('post', '/settings/integrations/external/erp/sync/links', {
      entity_type: 'invoice', local_id: `inv-${TAG}`, external_id: `erp-${TAG}`, reason,
    });
    expect(erpLink.status).toBe(201);
    const erpIn = await signedPost('/integrations/sync/erp/webhook', {
      event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: '7',
      company_code: 'HQ', payload: { amount: 10 },
    }, SECRET, `del-${TAG}-erp`);
    expect(erpIn.body.status).toBe('processed');
    // A wrong (or missing) company code is refused before anything is applied.
    expect((await signedPost('/integrations/sync/erp/webhook', {
      event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: '8',
      company_code: 'OTHER', payload: { amount: 11 },
    }, SECRET, `del-${TAG}-erp-wrong`)).status).toBe(403);
    expect((await signedPost('/integrations/sync/erp/webhook', {
      event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: '8',
      payload: { amount: 11 },
    }, SECRET, `del-${TAG}-erp-none`)).status).toBe(403);
    for (const provider of ['sap', 'oracle', 'dynamics', 'odoo', 'generic']) {
      expect((await api.call('put', '/settings/integrations/external/erp', {
        enabled: true, config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ', erp_provider: provider, sap_client: '100', oracle_organization_code: 'M1' },
        secret: SECRET, reason })).status).toBe(200);
      const foreign = provider === 'sap' ? 'oracle' : 'sap';
      expect((await signedPost('/integrations/sync/erp/webhook', {
        event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: '9',
        company_code: 'HQ', provider: foreign, payload: { amount: 12 },
      }, SECRET, `del-${TAG}-erp-foreign-${provider}`)).status).toBe(403);
      const own = await signedPost('/integrations/sync/erp/webhook', {
        event_type: 'invoice_updated', external_id: `erp-${TAG}`, external_version: `10-${provider}`,
        company_code: 'HQ', provider, payload: { amount: 12 },
      }, SECRET, `del-${TAG}-erp-own-${provider}`);
      expect(own.status, provider).toBe(200);
    }
    // Disabled with the secret kept: push is refused and no outbound event is recorded.
    expect((await api.call('put', '/settings/integrations/external/erp', {
      enabled: false,
      config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ' },
      reason,
    })).status).toBe(200);
    const before = await db.query(
      "SELECT count(*)::int AS n FROM sync_events WHERE link_id = $1 AND direction = 'outbound'", [erpLink.body.id]);
    expect((await api.call('post',
      `/settings/integrations/external/erp/sync/links/${erpLink.body.id}/push`,
      { payload: { amount: 10 }, reason })).status).toBe(403);
    const after = await db.query(
      "SELECT count(*)::int AS n FROM sync_events WHERE link_id = $1 AND direction = 'outbound'", [erpLink.body.id]);
    expect(after.rows[0].n).toBe(before.rows[0].n);
    const links = await api.call('get', '/settings/integrations/external/erp/sync/links');
    expect((links.body.items as Record<string, unknown>[]).some((l) => l.external_id === `erp-${TAG}`)).toBe(true);
  });

  it('ERP cannot be enabled without a company code; the scheduled tick only pushes due links (96311)', async () => {
    const { api } = await adminApi(app, db);
    // (a) The gate: enabling ERP without a company code is refused, like Jira without a project key.
    expect((await api.call('put', '/settings/integrations/external/erp', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP' },
      secret: SECRET, reason,
    })).status).toBe(422);
    // Turning it off without a code still works.
    expect((await api.call('put', '/settings/integrations/external/erp', {
      enabled: false, config: {}, reason,
    })).status).toBe(200);

    const saved = await api.call('put', '/settings/integrations/external/erp', {
      enabled: true,
      config: { base_url: 'https://127.0.0.1', system_name: 'Test ERP', company_code: 'HQ', sync_interval_minutes: 5 },
      secret: SECRET, reason,
    });
    expect(saved.status).toBe(200);

    const link = await api.call('post', '/settings/integrations/external/erp/sync/links', {
      entity_type: 'invoice', local_id: `inv-tick-${TAG}`, external_id: `erp-tick-${TAG}`, reason,
    });
    expect(link.status).toBe(201);

    // The manual run pushes the due link (the 127.0.0.1 provider URL is refused, so the failure is recorded).
    const run = await api.call('post', '/settings/integrations/external/erp/sync-runs', { reason });
    expect(run.status).toBe(201);
    expect(run.body.system).toBe('erp');
    expect(((run.body.results as Record<string, unknown>[]) ?? [])
      .some((r) => r.link_id === link.body.id && r.status === 'failed')).toBe(true);
    const afterRun = await db.query('SELECT status::text AS status FROM sync_links WHERE id = $1', [link.body.id]);
    expect(afterRun.rows[0].status).toBe('error');
    const events = await db.query(
      "SELECT count(*)::int AS n FROM sync_events WHERE link_id = $1 AND direction = 'outbound'", [link.body.id]);
    expect(events.rows[0].n).toBe(1);

    // (b) The tick itself, as the signed ext_sync_tick job: the link was just attempted inside its
    // interval, so the tick pushes nothing for it again; the system is not skipped.
    const svc = app.get(ExternalIntegrationsService);
    const tick = await svc.runSyncTick('erp');
    expect(tick.systems).toHaveLength(1);
    const [first] = tick.systems;
    expect(first?.system).toBe('erp');
    expect(first?.skipped).toBeNull();
    const afterTick = await db.query(
      "SELECT count(*)::int AS n FROM sync_events WHERE link_id = $1 AND direction = 'outbound'", [link.body.id]);
    expect(afterTick.rows[0].n).toBe(1);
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

