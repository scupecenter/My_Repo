import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  adminApi, externalIntegrationsLock, grantProfile, loggedIn, makeUser,
  releaseExternalIntegrationsLock, resetExternalIntegrations, startApp, superDb, Api, TEST_TOTP_ENC_KEY,
} from './helpers';
import {
  extActivationProof, extActivationProofMatches, extActivationProofValid, integrationEncKeys, pbxFingerprint, pbxMapEvent, pbxSyncHasMore,
  EXT_ACTIVATION_PROOF_KEY, EXT_ACTIVATION_PROOF_TTL_MS,
} from '../src/integrations/external-integrations.service';
import { connectorTemplate } from '../src/integrations/framework/connector-templates';
import { reportByKey, sourceKindOf } from '../src/reports/report-catalogue';

/** PBX telephony (migration 999989, point 53): off by default, activation only
 *  after a fresh successful connection test of exactly the saved values, sealed
 *  envelope secret, click-to-call with dedupe, signed inbound webhook with
 *  dedupe, call log, delete wipes config/secret/proof with no resurrection.
 *  The provider is unreachable in tests, so the proof a successful test would
 *  store is seeded directly to prove the gate; the failed-test path through
 *  the real door is exercised below. */

/** POST to the local test app without a bare fetch (SSRF gate): fixed loopback URL from app.getUrl(). */
function postWebhook(url: string, signature: string, body: string): Promise<{ status: number; json: () => Promise<unknown> }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-pbx-signature': signature } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode ?? 0, json: async () => JSON.parse(text) as unknown });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  app = await startApp();
  db = await superDb();
  const { api } = await adminApi(app, db);
  await resetExternalIntegrations(api, 'pbx integration test');
}, 600_000);
afterAll(async () => {
  try {
    const { api } = await adminApi(app, db);
    await resetExternalIntegrations(api, 'pbx integration test');
  } finally {
    await app.close();
    await db.end();
    await releaseExternalIntegrationsLock(lock);
  }
});

const reason = 'pbx integration test';
const CONFIG = {
  pbx_provider: 'generic',
  base_url: 'https://pbx.example.com',
  test_path: '/health',
  originate_path: '/calls',
  extension: '100',
  caller_id: '+218210000000',
  trunk: 'main-trunk',
  direction: 'two_way',
  extensions_path: '/extensions',
  recordings_path: '/recordings',
  cdr_path: '/cdr',
  sip_domain: 'pbx.example.com',
  sip_transport: 'tls',
  sip_port: 5061,
  conflict_policy: 'manual',
  pbx_field_map: { provider_call_id: 'uniqueid', from_number: 'src', to_number: 'dst', bill_seconds: 'billsec' },
  recording_enabled: false,
  webhook_enabled: true,
  timezone: 'Africa/Tripoli',
  sync_interval_minutes: 15,
};
const API_TOKEN = 'pbx-api-token-0123456789';
const WEBHOOK_SECRET = 'pbx-webhook-secret-0123456789';
const SECRET = JSON.stringify({ api_token: API_TOKEN, webhook_secret: WEBHOOK_SECRET });

async function seedProof(): Promise<void> {
  const key = integrationEncKeys(TEST_TOTP_ENC_KEY)![0]!;
  const proof = extActivationProof(key, 'pbx', pbxFingerprint(CONFIG, API_TOKEN, WEBHOOK_SECRET),
    Date.now() + EXT_ACTIVATION_PROOF_TTL_MS);
  await db.query(
    `UPDATE ext_integration_settings SET config = config || jsonb_build_object($1::text, $2::jsonb) WHERE kind = 'pbx'`,
    [EXT_ACTIVATION_PROOF_KEY, JSON.stringify(proof)]);
}

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

describe('pbx integration (999989)', () => {
  it('proof helpers bind kind, fingerprint and expiry', () => {
    const key = integrationEncKeys(TEST_TOTP_ENC_KEY)![0]!;
    const fp = pbxFingerprint(CONFIG, API_TOKEN, WEBHOOK_SECRET);
    const proof = extActivationProof(key, 'pbx', fp, Date.now() + EXT_ACTIVATION_PROOF_TTL_MS);
    expect(extActivationProofValid(key, proof, 'pbx', fp)).toBe(true);
    expect(extActivationProofValid(key, proof, 'pbx', pbxFingerprint({ ...CONFIG, extension: '101' }, API_TOKEN, WEBHOOK_SECRET))).toBe(false);
    expect(extActivationProofValid(key, proof, 'calendar', fp)).toBe(false);
    expect(extActivationProofValid(key, proof, 'pbx', fp, Date.now() + EXT_ACTIVATION_PROOF_TTL_MS + 1)).toBe(false);
    // Catalog: native scopes and webhook events are registered, defaults off-safe.
    const template = connectorTemplate('pbx');
    expect(template?.scopes.map((s) => s.name)).toContain('cdr:read');
    expect(template?.webhook_events).toContain('call_completed');
    expect(template?.secret_fields).toEqual(['api_token', 'webhook_secret', 'sip_password']);
    // Field Mapping: admin names win, aliases fill the rest, secrets never map.
    const mapped = pbxMapEvent(CONFIG, {
      uniqueid: 'call-9', src: '+218920000001', dst: '100', extension: '100',
      disposition: 'ANSWERED', billsec: 42, recording_id: 'rec-9', api_token: 'must-drop',
    });
    expect(mapped.provider_call_id).toBe('call-9');
    expect(mapped.from_number).toBe('+218920000001');
    expect(mapped.status).toBe('completed');
    expect((mapped.cdr as { bill_seconds: number }).bill_seconds).toBe(42);
    expect((mapped.recording as { provider_recording_id: string }).provider_recording_id).toBe('rec-9');
    expect(JSON.stringify(mapped)).not.toContain('must-drop');
    expect(pbxMapEvent(CONFIG, { extension: '101', extension_id: 'ext-101' }).provider_extension_id)
      .toBe('ext-101');
    // Pagination has no 20-page/2000-row cap: a full page always continues,
    // provider metadata wins over row count in both directions.
    expect(pbxSyncHasMore(100, 100, 20, {})).toBe(true);
    expect(pbxSyncHasMore(100, 100, 500, {})).toBe(true);
    expect(pbxSyncHasMore(3, 100, 1, { has_more: true })).toBe(true);
    expect(pbxSyncHasMore(100, 100, 7, { has_more: false })).toBe(false);
    expect(pbxSyncHasMore(100, 100, 7, { total_pages: 7 })).toBe(false);
    expect(pbxSyncHasMore(99, 100, 1, {})).toBe(false);
    // The tested-connection fingerprint stays enforced at use doors after the
    // 10-minute activation window: mac match yes, changed connection no.
    expect(extActivationProofMatches(key, proof, 'pbx', fp)).toBe(true);
    expect(extActivationProofMatches(key, proof, 'pbx',
      pbxFingerprint({ ...CONFIG, extension: '101' }, API_TOKEN, WEBHOOK_SECRET))).toBe(false);
    // Native SIP proof binds SIP only: the provider HTTP base and the
    // api_token/webhook_secret can neither prove nor invalidate it, while
    // the SIP domain and password do.
    const nativeConfig = { ...CONFIG, sip_mode: 'native', sip_username: 'sip100' };
    const nativeFp = pbxFingerprint(nativeConfig, API_TOKEN, WEBHOOK_SECRET, 'sip-pass-1');
    expect(pbxFingerprint({ ...nativeConfig, base_url: 'https://other.example.com' },
      'other-token', 'other-secret', 'sip-pass-1')).toBe(nativeFp);
    expect(pbxFingerprint({ ...nativeConfig, sip_domain: 'other.example.com' },
      API_TOKEN, WEBHOOK_SECRET, 'sip-pass-1')).not.toBe(nativeFp);
    expect(pbxFingerprint(nativeConfig, API_TOKEN, WEBHOOK_SECRET, 'sip-pass-2'))
      .not.toBe(nativeFp);
    // Report Center catalogue carries the PBX report as its own source.
    const def = reportByKey('pbx_telephony');
    expect(def).toBeTruthy();
    expect(sourceKindOf(def!)).toBe('pbx');
    expect(def!.title_ar).toContain('PBX');
    // Scheduled sync is a registered default with an interval.
    expect(template?.config_defaults.sync_interval_minutes).toBe(15);
  });

  it('off refuses calls; enabling without a test is 422; a failed test leaves no proof; delete wipes all', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/pbx/calls')).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/pbx/extensions')).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/pbx/report')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/pbx/test-connection', { reason })).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/pbx/recordings')).status).toBe(403);
    expect((await v.call('get', '/settings/integrations/external/pbx/cdr')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/pbx/sync', { reason })).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/pbx/delete', { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/pbx/calls',
      { destination: '+218910000000', dedup_key: 'pbx-test-off-1', reason })).status).toBe(403);

    // Enabling names missing fields, then the missing test.
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: {}, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: CONFIG, secret: SECRET, reason })).status).toBe(422);

    const configured = await api.call('put', '/settings/integrations/external/pbx',
      { enabled: false, config: CONFIG, secret: SECRET, reason });
    expect(configured.status).toBe(200);
    expect(configured.body.enabled).toBe(false);
    expect(configured.body.has_secret).toBe(true);
    expect(JSON.stringify(configured.body)).not.toContain(API_TOKEN);
    expect(JSON.stringify(configured.body)).not.toContain(WEBHOOK_SECRET);
    expect(JSON.stringify(configured.body)).not.toContain(EXT_ACTIVATION_PROOF_KEY);

    // Real door, unreachable provider: ok:false, never a silent pass, no proof.
    const tested = await api.call('post', '/settings/integrations/external/pbx/test-connection', { reason });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(false);
    expect(JSON.stringify(tested.body)).not.toContain(API_TOKEN);
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: CONFIG, reason })).status).toBe(422);

    await seedProof();
    const enabled = await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: CONFIG, reason });
    expect(enabled.status).toBe(200);
    expect(enabled.body.enabled).toBe(true);
    expect(JSON.stringify(enabled.body)).not.toContain(EXT_ACTIVATION_PROOF_KEY);

    // Changing the tested connection while enabled needs a new test.
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: { ...CONFIG, extension: '101' }, reason })).status).toBe(422);
    // Unchanged connection saves other fields without a retest.
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: { ...CONFIG, timezone: 'Africa/Tripoli' }, reason })).status).toBe(200);
  });

  it('click-to-call dedupes and records provider failure; signed webhook dedupes; unsigned is refused', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    const first = await api.call('post', '/settings/integrations/external/pbx/calls',
      { destination: '+218910000000', dedup_key: 'pbx-test-call-1', reason });
    expect(first.status).toBe(200);
    expect(first.body.status).toBe('dead_letter');
    expect(first.body.attempts).toBe(3);
    const again = await api.call('post', '/settings/integrations/external/pbx/calls',
      { destination: '+218910000000', dedup_key: 'pbx-test-call-1', reason });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);
    expect(again.body.attempts).toBe(3);

    const log = await api.call('get', '/settings/integrations/external/pbx/calls?limit=1&offset=0');
    expect(log.body.limit).toBe(1);
    expect(log.body.total).toBeGreaterThanOrEqual(1);
    expect(log.status).toBe(200);
    expect(log.body.items.filter((c: { dedup_key: string }) => c.dedup_key === 'pbx-test-call-1')).toHaveLength(1);
    expect(JSON.stringify(log.body)).not.toContain(API_TOKEN);

    const payload = JSON.stringify({
      event_id: 'evt-1', uniqueid: 'call-1', event_type: 'call_completed',
      direction: 'inbound', src: '+218920000000', dst: '100', extension: '100',
      extension_name: 'Reception', sip_username: 'sip100', extension_status: 'registered',
      status: 'completed', duration_seconds: 42, disposition: 'ANSWERED', billsec: 40, ring_seconds: 2,
      recording: { id: 'rec-1', format: 'wav', duration_seconds: 40, status: 'ready' },
    });
    const signature = `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(payload).digest('hex')}`;
    const hook = (sig: string) => postWebhook(`${app.getUrl()}/integrations/pbx/webhook`, sig, payload);
    expect((await hook('sha256=' + '0'.repeat(64))).status).toBe(401);
    const ok = await hook(signature);
    expect(ok.status).toBe(200);
    const okBody = await ok.json() as { duplicate?: boolean };
    expect(okBody.duplicate).toBe(false);
    const dup = await hook(signature);
    expect(dup.status).toBe(200);
    expect((await dup.json() as { duplicate?: boolean }).duplicate).toBe(true);

    const log2 = await api.call('get', '/settings/integrations/external/pbx/calls');
    const inbound = log2.body.items.filter((c: { provider_call_id: string }) => c.provider_call_id === 'call-1');
    expect(inbound).toHaveLength(1);
    expect(inbound[0].duration_seconds).toBe(42);
    expect(inbound[0].extension_id).toBeTruthy();

    // Applied locally: extension, recording and CDR entities with FKs, report.
    const extensions = await api.call('get', '/settings/integrations/external/pbx/extensions?limit=1&offset=0');
    expect(extensions.status).toBe(200);
    expect(extensions.body.total).toBeGreaterThanOrEqual(1);
    expect(extensions.body.items[0].extension).toBe('100');
    const recordings = await api.call('get', '/settings/integrations/external/pbx/recordings');
    expect(recordings.body.items.filter((r: { provider_recording_id: string }) => r.provider_recording_id === 'rec-1')).toHaveLength(1);
    const cdr = await api.call('get', '/settings/integrations/external/pbx/cdr');
    expect(cdr.body.items.filter((r: { bill_seconds: number }) => r.bill_seconds === 40)).toHaveLength(1);
    const report = await api.call('get', '/settings/integrations/external/pbx/report');
    expect(report.body.cdr_total).toBeGreaterThanOrEqual(1);
    expect(report.body.bill_seconds_total).toBeGreaterThanOrEqual(40);
    expect(JSON.stringify(report.body)).not.toContain(WEBHOOK_SECRET);
    // Admin door fills extension user_id (and unlinks), viewer is refused.
    const extId = extensions.body.items[0].id as string;
    const owner = await makeUser(db, { assigned: false });
    expect((await v.call('post', `/settings/integrations/external/pbx/extensions/${extId}/link-user`,
      { user_id: owner.id, reason })).status).toBe(403);
    const linked = await api.call('post', `/settings/integrations/external/pbx/extensions/${extId}/link-user`,
      { user_id: owner.id, reason });
    expect(linked.status).toBe(200);
    expect(linked.body.user_id).toBe(owner.id);
    const unlinked = await api.call('post', `/settings/integrations/external/pbx/extensions/${extId}/link-user`,
      { user_id: null, reason });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body.user_id).toBeNull();
    // Report Center: catalogue lists PBX for the admin, run returns metrics,
    // and a non-admin viewer neither sees nor runs it.
    const library = await api.call('get', '/reports/ready');
    expect(library.status).toBe(200);
    expect(library.body.items.map((i: { key: string }) => i.key)).toContain('pbx_telephony');
    const run = await api.call('post', '/reports/ready/pbx_telephony/run', {});
    expect(run.status).toBe(200);
    expect(run.body.rows.some((r: { metric: string }) => r.metric === 'calls_total')).toBe(true);
    const vLibrary = await v.call('get', '/reports/ready');
    expect(vLibrary.body.items.map((i: { key: string }) => i.key)).not.toContain('pbx_telephony');
    expect((await v.call('post', '/reports/ready/pbx_telephony/run', {})).status).toBe(403);
    // Scheduled tick due logic: enabled + interval + no recent pbx_sync run.
    const due = await db.query('SELECT pbx_sync_tick_due() AS due');
    expect(due.rows[0].due).toBe(true);

    // The one outbox carries the applied status, ids only, no secret/numbers.
    const outbox = await db.query(
      "SELECT subject FROM automation_event_outbox WHERE source = 'pbx' ORDER BY created_at DESC LIMIT 5");
    expect(outbox.rows.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(outbox.rows)).not.toContain(API_TOKEN);
    expect(JSON.stringify(outbox.rows)).not.toContain('+218920000000');

    // Conflict (manual): same provider call, different status/duration keeps
    // the local row and flags conflict, never silently overwrites.
    const conflictPayload = JSON.stringify({
      event_id: 'evt-2', uniqueid: 'call-1', event_type: 'call_answered',
      direction: 'inbound', src: '+218920000000', dst: '100', extension: '100',
      status: 'answered', duration_seconds: 99, disposition: 'BUSY', billsec: 77,
      recording: { id: 'rec-2', format: 'mp3', duration_seconds: 99, status: 'ready' },
    });
    const conflictSig = `sha256=${createHmac('sha256', WEBHOOK_SECRET).update(conflictPayload).digest('hex')}`;
    const conflictRes = await postWebhook(`${app.getUrl()}/integrations/pbx/webhook`, conflictSig, conflictPayload);
    expect(conflictRes.status).toBe(200);
    const conflictBody = await conflictRes.json() as { conflict?: boolean; call?: { status: string; duration_seconds: number } };
    expect(conflictBody.conflict).toBe(true);
    expect(conflictBody.call?.status).toBe('completed');
    expect(conflictBody.call?.duration_seconds).toBe(42);
    // The conflict policy governs the whole event: recording and CDR of the
    // differing event do not overwrite the local rows either.
    const recordingsAfter = await api.call('get', '/settings/integrations/external/pbx/recordings');
    expect(recordingsAfter.body.items.filter((r: { provider_recording_id: string }) =>
      r.provider_recording_id === 'rec-2')).toHaveLength(0);
    const cdrAfter = await api.call('get', '/settings/integrations/external/pbx/cdr');
    expect(cdrAfter.body.items.filter((r: { bill_seconds: number }) => r.bill_seconds === 77)).toHaveLength(0);

    // Sync against the unreachable provider dead-letters visibly, ok:false.
    const sync = await api.call('post', '/settings/integrations/external/pbx/sync', { reason });
    expect(sync.status).toBe(200);
    expect(sync.body.ok).toBe(false);
  });

  it('delete wipes config, secret and proof; nothing revives', async () => {
    const { api } = await adminApi(app, db);
    const deleted = await api.call('put', '/settings/integrations/external/pbx',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    // Full delete: every local PBX row is gone, report is zero.
    expect(deleted.body.deleted).toBe(true);
    expect(deleted.body.wiped.calls).toBeGreaterThanOrEqual(1);
    const report = await api.call('get', '/settings/integrations/external/pbx/report');
    expect(report.body.calls_total).toBe(0);
    expect(report.body.extensions_total).toBe(0);
    expect(report.body.recordings_total).toBe(0);
    expect(report.body.cdr_total).toBe(0);
    const calls = await api.call('get', '/settings/integrations/external/pbx/calls');
    expect(calls.body.total).toBe(0);
    const outboxAfter = await db.query(
      "SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'pbx'");
    expect(outboxAfter.rows[0].n).toBe(0);
    expect((await api.call('put', '/settings/integrations/external/pbx',
      { enabled: true, config: CONFIG, reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/pbx/calls',
      { destination: '+218910000000', dedup_key: 'pbx-test-after-delete', reason })).status).toBe(403);
    const list = await api.call('get', '/settings/integrations/external');
    const item = list.body.items.find((i: { kind: string }) => i.kind === 'pbx');
    expect(item.enabled).toBe(false);
    expect(item.has_secret).toBe(false);
    expect(JSON.stringify(item)).not.toContain(EXT_ACTIVATION_PROOF_KEY);
  });
});
