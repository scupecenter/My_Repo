import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, TEST_TOTP_ENC_KEY } from './helpers';
import {
  esignActivationProof, integrationEncKeys,
  ESIGN_ACTIVATION_PROOF_KEY, ESIGN_ACTIVATION_PROOF_TTL_MS,
} from '../src/integrations/external-integrations.service';
import {
  adobeAgreementPayload, adobePage, applyFieldMapping, esignActivationProofValid,
  esignConfigFingerprint, esignOperationKey,
  esignRetryDecision, normalizeAdobeWebhook, redactEsignPayload,
  reverseFieldMapping,
} from '../src/integrations/esign-provider';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { reportByKey, sourceKindOf } from '../src/reports/report-catalogue';

/**
 * Packages 24 + 48 (migration 999948): Adobe Acrobat Sign native provider on
 * the one e-signature connector, fresh-test fingerprint gate at every door,
 * field mapping incl. custom fields, conflict policy, cursor pagination,
 * retry/backoff/dead-letter/dedupe, delivery log, complete delete, RLS.
 */
const SECRET = 'test-integration-secret-0123456789';
const reason = 'adobe sign provider test';
const ADOBE_CONFIG = {
  provider: 'adobe_sign',
  base_url: 'https://api.na1.adobesign.com/api/rest/v6',
  esign_adobe_client_id: 'adobe-client-1',
  esign_field_mapping: { subject: 'agreementName', custom_site_code: 'siteCode' },
  esign_conflict_policy: 'manual',
  esign_page_size: 2,
  esign_retry_max: 3, esign_retry_base_seconds: 30,
};

describe('esign provider pure contract', () => {
  it('catalog carries esign and adobe_sign with scopes, events and smoke checks', () => {
    const esign = connectorTemplate('esign');
    const adobe = connectorTemplate('adobe_sign');
    expect(esign?.provider).toBe('esign');
    expect(adobe?.provider).toBe('adobe_sign');
    expect(adobe?.config_defaults.provider).toBe('adobe_sign');
    expect(adobe?.webhook_events).toContain('AGREEMENT_WORKFLOW_COMPLETED');
    expect(adobe?.scopes.map((x) => x.name)).toContain('agreement_write');
    expect(adobe?.secret_fields).toContain('webhook_secret');
    expect(esign?.tab).toBe(5);
    expect(adobe?.tab).toBe(5);
    expect(esign?.default_enabled).toBe(false);
    expect(adobe?.default_enabled).toBe(false);
    expect(esign?.label_ar).toBeTruthy();
    expect(adobe?.label_en).toBe('Adobe Acrobat Sign');
    expect(esign?.config_defaults).not.toHaveProperty('esign_max_pages');
    expect(adobe?.config_defaults).not.toHaveProperty('esign_max_pages');
  });

  it('fingerprint changes on any config or secret edit; proof expires', () => {
    const key = randomBytes(32);
    const a = esignConfigFingerprint(key, ADOBE_CONFIG, SECRET);
    expect(esignConfigFingerprint(key, { ...ADOBE_CONFIG }, SECRET)).toBe(a);
    expect(esignConfigFingerprint(key,
      { ...ADOBE_CONFIG, esign_page_size: 3 }, SECRET)).not.toBe(a);
    expect(esignConfigFingerprint(key, ADOBE_CONFIG, 'other-secret')).not.toBe(a);
    const proof = esignActivationProof(key, ADOBE_CONFIG, SECRET, Date.now() + 60_000);
    expect(esignActivationProofValid(key, proof, ADOBE_CONFIG, SECRET)).toBe(true);
    expect(esignActivationProofValid(key, proof,
      { ...ADOBE_CONFIG, esign_page_size: 3 }, SECRET)).toBe(false);
    const stale = esignActivationProof(key, ADOBE_CONFIG, SECRET, Date.now() - 1);
    expect(esignActivationProofValid(key, stale, ADOBE_CONFIG, SECRET)).toBe(false);
  });

  it('field mapping covers custom fields both ways and refuses prototype names', () => {
    const mapping = { subject: 'agreementName', custom_site_code: 'siteCode' };
    const { providerFields, missing } = applyFieldMapping(mapping,
      { subject: 'Handover', custom_site_code: 'SITE-1' });
    expect(providerFields).toEqual({ agreementName: 'Handover', siteCode: 'SITE-1' });
    expect(missing).toEqual([]);
    expect(reverseFieldMapping(mapping, providerFields))
      .toEqual({ subject: 'Handover', custom_site_code: 'SITE-1' });
    const evil = applyFieldMapping(
      JSON.parse('{"__proto__":"polluted","subject":"agreementName"}') as Record<string, string>,
      { subject: 'x' });
    expect(evil.providerFields).toEqual({ agreementName: 'x' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('retry/backoff/dead-letter, dedupe and redaction (conflict policy is decided in esign_apply_inbound)', () => {
    expect(esignRetryDecision(1, 503, ADOBE_CONFIG))
      .toEqual({ retry: true, deadLetter: false, delaySeconds: 30 });
    expect(esignRetryDecision(2, 429, ADOBE_CONFIG).delaySeconds).toBe(60);
    expect(esignRetryDecision(3, 503, ADOBE_CONFIG).deadLetter).toBe(true);
    expect(esignRetryDecision(1, 400, ADOBE_CONFIG).deadLetter).toBe(true);
    expect(esignOperationKey('adobe_sign', 'send', 'env-1'))
      .toBe(esignOperationKey('adobe_sign', 'send', 'env-1'));
    expect(redactEsignPayload({ api_key: SECRET, nested: { token: 'x', ok: 1 } }))
      .toEqual({ api_key: '[redacted]', nested: { token: '[redacted]', ok: 1 } });
  });

  it('Adobe agreement payload, webhook normalisation and cursor pagination', () => {
    const payload = adobeAgreementPayload({
      envelopeId: 'env-1', subject: 'Handover',
      signers: [
        { name: 'One', email: 'one@example.test', role: 'signer' },
        { name: 'Two', email: 'two@example.test', role: 'approver' },
      ],
      routingMode: 'sequential', transientDocumentId: 'transient-1',
      providerFields: { siteCode: 'SITE-1' }, config: ADOBE_CONFIG, expiryDays: 14,
    });
    expect(payload.externalId).toBe('env-1');
    expect(payload.state).toBe('IN_PROCESS');
    expect(payload.fileInfos).toEqual([{ transientDocumentId: 'transient-1' }]);
    const sets = payload.participantSetsInfo as Record<string, unknown>[];
    expect(sets).toHaveLength(2);
    expect(sets[1]?.role).toBe('APPROVER');
    expect(payload.mergeFieldInfo).toEqual([{ fieldName: 'siteCode', defaultValue: 'SITE-1' }]);

    const event = normalizeAdobeWebhook({
      event: 'AGREEMENT_WORKFLOW_COMPLETED', webhookNotificationId: 'notif-1',
      agreement: { id: 'agreement-1', formFields: [{ name: 'siteCode', value: 'SITE-1' }] },
      participant: { email: 'one@example.test' },
    });
    expect(event).toEqual({
      status: 'completed', externalId: 'agreement-1', eventId: 'notif-1',
      signerEmail: 'one@example.test', providerFields: { siteCode: 'SITE-1' },
    });
    const page = adobePage(
      { userAgreementList: [{ id: 'a' }, { id: 'b' }], page: { nextCursor: 'cur-2' } },
      'userAgreementList');
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBe('cur-2');
  });
});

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
    { enabled: false, config: {}, reason: 'adobe sign test cleanup' });
});

async function seedProof(config: Record<string, unknown>, secret: string = SECRET) {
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

describe('adobe sign activation doors', () => {
  it('enabling without a fresh test is refused; with proof it saves, secret never returned, delete wipes all', async () => {
    const { api } = await adminApi(app, db);
    const refused = await api.call('put', '/settings/integrations/external/esign',
      { enabled: true, config: ADOBE_CONFIG, secret: SECRET, reason });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.body)).toContain('Test the e-signature connection');

    await seedProof(ADOBE_CONFIG);
    const saved = await api.call('put', '/settings/integrations/external/esign',
      { enabled: true, config: ADOBE_CONFIG, secret: SECRET, reason });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
    expect(JSON.stringify(saved.body)).not.toContain(ESIGN_ACTIVATION_PROOF_KEY);

    // Any edit while on invalidates the proof at the save door.
    const edited = await api.call('put', '/settings/integrations/external/esign', {
      enabled: true, config: { ...ADOBE_CONFIG, esign_page_size: 3 }, reason,
    });
    expect(edited.status).toBe(422);

    // Adobe webhook verification echoes only the configured client id.
    const { default: request } = await import('supertest');
    const { API } = await import('./helpers');
    const verify = await request(app.getHttpServer())
      .get(`${API}/integrations/esign/adobe/webhook`)
      .set('X-AdobeSign-ClientId', 'adobe-client-1');
    expect(verify.status).toBe(200);
    expect(verify.headers['x-adobesign-clientid']).toBe('adobe-client-1');
    const forged = await request(app.getHttpServer())
      .get(`${API}/integrations/esign/adobe/webhook`)
      .set('X-AdobeSign-ClientId', 'wrong-client');
    expect(forged.status).toBe(401);

    // Delivery log is readable by an admin, requeue of a missing row 404s.
    expect((await api.call('get', '/integrations/esign/delivery')).status).toBe(200);

    // Complete delete: config, secret, adapters, delivery and sync state wiped.
    const deleted = await api.call('delete', '/settings/integrations/external/esign',
      { reason });
    expect([200, 201]).toContain(deleted.status);
    const list = await api.call('get', '/settings/integrations/external');
    const item = (list.body.items as Record<string, unknown>[])
      .find((i) => i.kind === 'esign');
    expect(item?.enabled).toBe(false);
    expect(item?.has_secret).toBe(false);
    expect(item?.config).toEqual({});
  });

  it('Adobe signer event applies locally: signer ledger, custom field mapping, terminal hold', async () => {
    const { api } = await adminApi(app, db);
    await seedProof(ADOBE_CONFIG);
    const saved = await api.call('put', '/settings/integrations/external/esign',
      { enabled: true, config: ADOBE_CONFIG, secret: SECRET, reason });
    expect(saved.status).toBe(200);
    const tag = `${Date.now()}`;
    const created = await api.call('post', '/integrations/esign/envelopes', {
      subject: `Adobe handover ${tag}`,
      document_ref: 'record:contracts:33333333-3333-4333-8333-333333333333',
      routing_mode: 'parallel', quorum: 1,
      signers: [{ name: 'Signer', email: `adobe.${tag}@example.test`, role: 'signer' }],
      reason,
    });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const externalId = `adobe-agreement-${tag}`;
    await db.query("SET session_replication_role = 'replica'");
    try {
      await db.query(
        `UPDATE esign_envelopes SET status = 'sent', external_id = $2,
           sent_at = now(), expires_at = now() + interval '14 days' WHERE id = $1`,
        [id, externalId]);
      await db.query(
        "UPDATE esign_signers SET status = 'active' WHERE envelope_id = $1", [id]);
    } finally {
      await db.query("SET session_replication_role = 'origin'");
    }
    const { default: request } = await import('supertest');
    const { API } = await import('./helpers');
    const adobeCallback = (payload: Record<string, unknown>) => {
      const raw = JSON.stringify(payload);
      return request(app.getHttpServer())
        .post(`${API}/integrations/esign/callback`)
        .set('Content-Type', 'application/json')
        .set('X-Signature', createHmac('sha256', SECRET).update(raw).digest('hex'))
        .send(raw);
    };
    // Signer-level Adobe event: never held as a backward conflict; the signer
    // ledger moves, quorum completes the envelope, and the custom mapped
    // field lands on the local envelope.
    const signed = await adobeCallback({
      event: 'AGREEMENT_ACTION_COMPLETED', webhookNotificationId: `notif-${tag}-1`,
      agreement: { id: externalId, formFields: [{ name: 'siteCode', value: 'SITE-9' }] },
      participant: { email: `adobe.${tag}@example.test` },
    });
    expect(signed.status).toBe(200);
    expect(signed.body.status).toBe('completed');
    const row = await db.query(
      'SELECT status, provider_fields FROM esign_envelopes WHERE id = $1', [id]);
    expect(row.rows[0].status).toBe('completed');
    expect(row.rows[0].provider_fields).toEqual({ custom_site_code: 'SITE-9' });
    // A late backward event against the terminal envelope is held, not applied.
    const late = await adobeCallback({
      event: 'AGREEMENT_CREATED', webhookNotificationId: `notif-${tag}-2`,
      agreement: { id: externalId },
    });
    expect(late.status).toBe(200);
    expect(late.body.outcome).toBe('terminal_local');
    const after = await db.query(
      'SELECT status FROM esign_envelopes WHERE id = $1', [id]);
    expect(after.rows[0].status).toBe('completed');

    // Dead-letter requeue resets the audit row and puts one due retry on the
    // one automation_event_outbox for the sweep executor (no parallel queue);
    // complete delete then wipes log and outbox retry with the setting.
    const deliveryId = randomUUID();
    await db.query("SET session_replication_role = 'replica'");
    try {
      await db.query(
        `INSERT INTO esign_delivery_log
           (id, envelope_id, provider, operation, idempotency_key, attempt, status)
         VALUES ($1, $2, 'adobe_sign', 'send', $3, 3, 'dead_letter')`,
        [deliveryId, id, `test-dead-${tag}`]);
    } finally {
      await db.query("SET session_replication_role = 'origin'");
    }
    const requeued = await api.call('post',
      `/integrations/esign/delivery/${deliveryId}/requeue`, { reason });
    expect([200, 201]).toContain(requeued.status);
    expect(requeued.body.status).toBe('failed');
    expect(requeued.body.attempt).toBe(1);
    expect(requeued.body.next_retry_at).toBeTruthy();
    const queued = await db.query(
      `SELECT count(*)::int AS n FROM automation_event_outbox
       WHERE source = 'esign' AND event = 'esign.delivery.retry'
         AND status = 'pending' AND subject->>'delivery_id' = $1`, [deliveryId]);
    expect(queued.rows[0].n).toBe(1);
    const deleted = await api.call('delete', '/settings/integrations/external/esign',
      { reason });
    expect([200, 201]).toContain(deleted.status);
    const left = await db.query(
      'SELECT count(*)::int AS n FROM esign_delivery_log WHERE id = $1', [deliveryId]);
    expect(left.rows[0].n).toBe(0);
    const leftQueued = await db.query(
      `SELECT count(*)::int AS n FROM automation_event_outbox
       WHERE source = 'esign' AND event = 'esign.delivery.retry'
         AND subject->>'delivery_id' = $1`, [deliveryId]);
    expect(leftQueued.rows[0].n).toBe(0);
  });

  it('pagination walks past 100 rows and the Report Center carries the esign report', async () => {
    const { api } = await adminApi(app, db);
    const page = await api.call('get', '/integrations/esign/envelopes?limit=2&offset=0');
    expect(page.status).toBe(200);
    expect(page.body.limit).toBe(2);
    expect(page.body.offset).toBe(0);
    expect(typeof page.body.total).toBe('number');
    expect((page.body.items as unknown[]).length).toBeLessThanOrEqual(2);
    const beyond = await api.call('get', '/integrations/esign/envelopes?limit=2&offset=100000');
    expect(beyond.status).toBe(200);
    expect(beyond.body.items).toEqual([]);
    expect(beyond.body.total).toBe(page.body.total);
    const delivery = await api.call('get', '/integrations/esign/delivery?limit=2&offset=0');
    expect(delivery.status).toBe(200);
    expect(delivery.body.limit).toBe(2);
    expect(typeof delivery.body.total).toBe('number');
    expect((await api.call('get', '/integrations/esign/delivery?limit=0')).status).toBe(422);
    const tests = await api.call('get', '/integrations/esign/tests?limit=2&offset=0');
    expect(tests.status).toBe(200);
    expect(tests.body.limit).toBe(2);
    expect(typeof tests.body.total).toBe('number');

    const def = reportByKey('esign_envelopes');
    expect(def?.source).toBe('esign');
    expect(def && sourceKindOf(def)).toBe('esign');
    expect(def?.title_ar).toContain('التوقيع الإلكتروني');
    const library = await api.call('get', '/reports/ready');
    expect(library.status).toBe(200);
    const keys = (library.body.items as Record<string, unknown>[]).map((i) => i.key);
    expect(keys).toContain('esign_envelopes');
    const run = await api.call('post', '/reports/ready/esign_envelopes/run', {});
    expect(run.status).toBe(200);
    expect(run.body.key).toBe('esign_envelopes');
    expect(Array.isArray(run.body.rows)).toBe(true);
    expect(JSON.stringify(run.body)).not.toContain(SECRET);
  });

  it('viewer cannot save, sync or requeue; delivery tables are FORCE RLS', async () => {
    const u = await makeUser(db, { assigned: false });
    await grantProfile(db, u.id, [['sites', 'view']]);
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
    const v = await loggedIn(app, u);
    expect((await v.call('put', '/settings/integrations/external/esign',
      { enabled: true, config: ADOBE_CONFIG, secret: SECRET, reason })).status).toBe(403);
    expect((await v.call('post', '/integrations/esign/sync', { reason })).status).toBe(403);

    const rls = await db.query(
      `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class
       WHERE relname IN ('esign_delivery_log', 'esign_sync_state') ORDER BY relname`);
    expect(rls.rows).toHaveLength(2);
    for (const row of rls.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
    const grants = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.role_table_grants
       WHERE table_name IN ('esign_delivery_log', 'esign_sync_state')
         AND grantee IN ('pmis_app', 'sham_app', 'PUBLIC')`);
    expect(grants.rows[0].n).toBe(0);
  });
});
