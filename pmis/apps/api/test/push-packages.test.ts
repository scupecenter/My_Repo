import { describe, expect, it } from 'vitest';
import {
  applyFieldMapping, classifyPushOutcome, dedupeByToken, deviceTokenProblem, paginatePush,
  pushActivationVerdict, pushConfigFingerprint, pushConflictVerdict, pushDeletePlan,
  apnsPushHost, pushEndpointProblem, pushPinnedHostProblem, pushProviderFingerprint, vapidSubjectProblem,
} from '../src/push/push-delivery';
import {
  chunkExpo, expoReceiptCall, expoSendCall, oneSignalProbeCall,
  oneSignalSendCall, oneSignalSubscriptionsCall, parseExpoReceipts, parseExpoTickets,
  parseOneSignalResult, parseOneSignalSubscriptions,
} from '../src/push/expo-onesignal';
import { CONNECTOR_TEMPLATES } from '../src/integrations/framework/connector-templates';

/** Packages 8/23/60: Web Push, FCM/APNs outcomes, Expo/OneSignal (mock payloads). */
describe('push packages', () => {
  it('classifies delivery outcomes for log, prune, retry and dead-letter', () => {
    expect(classifyPushOutcome(201).kind).toBe('delivered');
    expect(classifyPushOutcome(410).kind).toBe('prune_token');
    expect(classifyPushOutcome(400, null, 'messaging/registration-token-not-registered').kind).toBe('prune_token');
    expect(classifyPushOutcome(429, '30')).toMatchObject({ kind: 'retry', retryAfterSeconds: 30 });
    expect(classifyPushOutcome(503).kind).toBe('retry');
    expect(classifyPushOutcome(400).kind).toBe('dead_letter');
  });
  it('refuses SSRF push endpoints and bad VAPID subjects', () => {
    expect(pushEndpointProblem('https://fcm.googleapis.com/fcm/send/x')).toBe(null);
    expect(pushEndpointProblem('http://push.example.com/x')).toBe('endpoint_not_https');
    expect(pushEndpointProblem('https://127.0.0.1/x')).toBe('endpoint_private_address');
    expect(pushEndpointProblem('https://10.0.0.5/x')).toBe('endpoint_private_address');
    expect(pushEndpointProblem('https://user:pass@push.example.com/x')).toBe('endpoint_has_credentials');
    expect(pushEndpointProblem('https://localhost/x')).toBe('endpoint_localhost');
    expect(vapidSubjectProblem('mailto:admin@example.com')).toBe(null);
    expect(vapidSubjectProblem('admin@example.com')).toBe('vapid_subject_invalid');
    expect(pushEndpointProblem('https://[::ffff:127.0.0.1]/x')).toBe('endpoint_private_address');
    expect(pushEndpointProblem('https://[::1]/x')).toBe('endpoint_private_address');
    expect(pushEndpointProblem('https://198.18.0.1/x')).toBe('endpoint_private_address');
  });
  it('validates FCM/APNs/Expo token shapes', () => {
    expect(deviceTokenProblem('ios', 'a'.repeat(64))).toBe(null);
    expect(deviceTokenProblem('ios', 'xyz')).toBe('apns_token_shape');
    expect(deviceTokenProblem('expo', 'ExponentPushToken[abc123]')).toBe(null);
    expect(deviceTokenProblem('android', 'short')).toBe('fcm_token_shape');
    expect(deviceTokenProblem('onesignal', '123e4567-e89b-12d3-a456-426614174000')).toBe(null);
    expect(deviceTokenProblem('onesignal', 'nope')).toBe('onesignal_token_shape');
  });
  it('locks activation until tested with the exact fingerprint; secret rotation changes it', () => {
    const fp = pushConfigFingerprint({ provider: 'expo', enabled: true, api_key: 'sealed-value' });
    const fp2 = pushConfigFingerprint({ provider: 'expo', enabled: true, api_key: 'other-value' });
    expect(fp).not.toBe(fp2);
    expect(fp).not.toContain('sealed-value');
    expect(pushActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: null, testOk: false }).allowed).toBe(false);
    expect(pushActivationVerdict({ enabled: true, fingerprint: fp, testedFingerprint: fp, testOk: true }).allowed).toBe(true);
    expect(pushDeletePlan('onesignal')).toHaveLength(4);
  });
  it('builds Expo send/receipt calls, chunks at 100 and parses tickets', () => {
    const msgs = Array.from({ length: 250 }, (_, i) => ({
      token: `ExponentPushToken[t${i}]`, title: 'T', body: 'B',
    }));
    expect(chunkExpo(msgs).map((c) => c.length)).toEqual([100, 100, 50]);
    const call = expoSendCall(msgs.slice(0, 2));
    expect(new URL(call.url).host).toBe('exp.host');
    expect(JSON.parse(call.body)).toHaveLength(2);
    expect(expoReceiptCall(['r1']).url).toContain('getReceipts');
    const tickets = parseExpoTickets({ data: [
      { status: 'ok', id: 'r1' },
      { status: 'error', details: { error: 'DeviceNotRegistered' } },
    ] });
    expect(tickets).toEqual([
      { ok: true, receiptId: 'r1', errorCode: null },
      { ok: false, receiptId: null, errorCode: 'DeviceNotRegistered' },
    ]);
    expect(classifyPushOutcome(200, null, 'DeviceNotRegistered').kind).toBe('prune_token');
    expect(classifyPushOutcome(404, null, 'DeviceNotRegistered').kind).toBe('prune_token');
  });
  it('builds OneSignal send/probe calls on the fixed host and parses results', () => {
    const cfg = { appId: 'app-1', restApiKey: 'sealed' };
    const call = oneSignalSendCall(cfg, [{ token: 'sub-1', title: 'T', body: 'B' }]);
    expect(new URL(call.url).host).toBe('api.onesignal.com');
    expect(JSON.parse(call.body)).toMatchObject({ app_id: 'app-1', include_subscription_ids: ['sub-1'] });
    expect(oneSignalProbeCall(cfg).url).toContain('/apps/app-1');
    expect(parseOneSignalResult({ id: 'n1', recipients: 3 })).toMatchObject({ ok: true, recipients: 3 });
    expect(parseOneSignalResult({ errors: ['bad app'] }).ok).toBe(false);
    expect(parseOneSignalResult({ errors: [{ message: 'bad app' }] }).errors).toEqual(['bad app']);
  });
  it('applies Expo receipts locally: ok clears, gone prunes', () => {
    const receipts = parseExpoReceipts({ data: {
      r1: { status: 'ok' },
      r2: { status: 'error', details: { error: 'DeviceNotRegistered' } },
    } });
    expect(receipts).toEqual([
      { id: 'r1', ok: true, errorCode: null },
      { id: 'r2', ok: false, errorCode: 'DeviceNotRegistered' },
    ]);
    expect(classifyPushOutcome(400, null, receipts[1]!.errorCode).kind).toBe('prune_token');
  });
  it('field mapping, conflict policy, dedupe and pagination', () => {
    expect(applyFieldMapping({ type: 'notification', url: '/inbox' }, { type: 'kind' }))
      .toEqual({ kind: 'notification', url: '/inbox' });
    expect(pushConflictVerdict('keep_first', false).allowed).toBe(false);
    expect(pushConflictVerdict('newest_wins', false).allowed).toBe(true);
    expect(pushConflictVerdict('reject', true).allowed).toBe(true);
    expect(dedupeByToken([{ device_token: 'a' }, { device_token: 'a' }, { device_token: 'b' }]))
      .toHaveLength(2);
    const rows = [{ id: '1' }, { id: '2' }, { id: '3' }];
    expect(paginatePush(rows, 2)).toEqual({ items: rows.slice(0, 2), next_cursor: '2' });
    expect(paginatePush(rows, 2, '2')).toEqual({ items: rows.slice(2), next_cursor: null });
    expect(paginatePush(rows, 2, 'missing')).toEqual({ items: [], next_cursor: null });
  });
  it('registered in the central catalogue, OFF, sealed secrets, test smoke check', () => {
    for (const k of ['push', 'fcm_apns', 'expo_onesignal']) {
      const t = CONNECTOR_TEMPLATES.find((x) => x.key === k)!;
      expect(t).toBeDefined();
      expect(t.secret_fields.length).toBeGreaterThan(0);
      expect(t.smoke_checks).toContain('test_connection');
    }
    expect(CONNECTOR_TEMPLATES.find((x) => x.key === 'fcm_apns')!.config_defaults.enabled).toBe(false);
  });
  it('fingerprint covers mapping, policy and sealed-secret rotation, never the secret', () => {
    const a = pushProviderFingerprint('expo', '', 'sealed-a', { type: 'kind' }, 'newest_wins');
    expect(a).not.toBe(pushProviderFingerprint('expo', '', 'sealed-a', {}, 'newest_wins'));
    expect(a).not.toBe(pushProviderFingerprint('expo', '', 'sealed-a', { type: 'kind' }, 'reject'));
    expect(a).not.toBe(pushProviderFingerprint('expo', '', 'sealed-b', { type: 'kind' }, 'newest_wins'));
    expect(a).not.toBe(pushProviderFingerprint('expo', '', null, { type: 'kind' }, 'newest_wins'));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
  it('pins APNs/FCM to fixed official hosts only (package 23 point 7)', () => {
    expect(apnsPushHost(false)).toBe('https://api.push.apple.com');
    expect(apnsPushHost(true)).toBe('https://api.sandbox.push.apple.com');
    expect(pushPinnedHostProblem('apns', apnsPushHost(false))).toBe(null);
    expect(pushPinnedHostProblem('apns', apnsPushHost(true))).toBe(null);
    expect(pushPinnedHostProblem('fcm', 'https://fcm.googleapis.com/v1/projects/p/messages:send')).toBe(null);
    expect(pushPinnedHostProblem('fcm', 'https://oauth2.googleapis.com/token')).toBe(null);
    // Look-alike, downgrade, credential and private-literal hosts are refused
    // before any DNS resolution; pinned-https then pins validated addresses.
    expect(pushPinnedHostProblem('apns', 'https://api.push.apple.com.evil.example/3/device/x')).toBe('push_host_not_allowed');
    expect(pushPinnedHostProblem('fcm', 'https://fcm.googleapis.com.evil.example/v1')).toBe('push_host_not_allowed');
    expect(pushPinnedHostProblem('fcm', 'http://fcm.googleapis.com/v1')).toBe('push_host_not_https');
    expect(pushPinnedHostProblem('apns', 'https://user:pass@api.push.apple.com/3/device/x')).toBe('push_host_has_credentials');
    expect(pushPinnedHostProblem('fcm', 'https://127.0.0.1/v1')).toBe('push_host_not_allowed');
    expect(pushPinnedHostProblem('fcm', 'https://metadata.google.internal/computeMetadata/v1')).toBe('push_host_not_allowed');
    expect(pushPinnedHostProblem('expo', 'https://exp.host/--/api/v2/push/send')).toBe(null);
    expect(pushPinnedHostProblem('onesignal', 'https://api.onesignal.com/notifications')).toBe(null);
    expect(pushPinnedHostProblem('onesignal', 'https://exp.host/--/api/v2/push/send')).toBe('push_host_not_allowed');
  });
  it('pages OneSignal subscriptions inbound and flags disabled/invalid for pruning (package 60 point 6)', () => {
    const cfg = { appId: 'app-1', restApiKey: 'sealed' };
    const call = oneSignalSubscriptionsCall(cfg, 300, 600);
    expect(new URL(call.url).host).toBe('api.onesignal.com');
    expect(call.url).toContain('/apps/app-1/subscriptions?limit=300&offset=600');
    expect(oneSignalSubscriptionsCall(cfg, 9999, -5).url).toContain('limit=300&offset=0');
    const subs = parseOneSignalSubscriptions({ subscriptions: [
      { id: 'sub-ok', enabled: true },
      { id: 'sub-off', enabled: false },
      { id: 'sub-gone', invalid_identifier: true },
      { id: 'sub-unsub', notification_types: -2 },
      { enabled: true },
    ] });
    expect(subs).toEqual([
      { id: 'sub-ok', enabled: true, invalid: false },
      { id: 'sub-off', enabled: false, invalid: false },
      { id: 'sub-gone', enabled: true, invalid: true },
      { id: 'sub-unsub', enabled: false, invalid: true },
    ]);
    expect(parseOneSignalSubscriptions(null)).toEqual([]);
  });
  it('complete delete plan covers VAPID config, secret, subscriptions (package 8 point 5)', () => {
    expect(pushDeletePlan('web')).toHaveLength(4);
    expect(pushDeletePlan('web').join(' ')).toContain('sealed web secrets');
  });
});

import { PUSH_PROVIDER_CATALOG, pushReportRows, pushMobileStatus } from "../src/push/push-delivery";
import { readFileSync } from "node:fs";
describe("packages 8/23/60 audit completion", () => {
  it("central catalogue tab 2, OFF, ar/en, report + mobile rows", () => {
    expect(PUSH_PROVIDER_CATALOG.map((e) => e.key)).toEqual(["web", "fcm", "apns", "expo", "onesignal"]);
    for (const e of PUSH_PROVIDER_CATALOG) {
      expect(e.tab).toBe(2); expect(e.defaultEnabled).toBe(false);
      expect(e.labelAr.length).toBeGreaterThan(0);
    }
    expect(pushReportRows({ fcm: { enabled: true, deadLetters: 2 } })[1]).toMatchObject({ key: "fcm", tab: 2, dead_letters: 2 });
    expect(pushMobileStatus({}, "ar")[0]!.label).toContain("إشعارات");
  });
  it("migration: settings tab 2, FCM/APNs delete, one automation outbox", () => {
    const sql = readFileSync(new URL("../prisma/migrations/9999895_push_audit_completion/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain("settings_registry");
    expect(sql).toContain('"tab": 2');
    expect(sql).toContain("mobile_push_delete");
    expect(sql).toContain("connect_mobile_push_secrets");
    expect(sql).toContain("push_queue_sync");
    expect(sql).toContain("automation_event_outbox");
    expect(sql).toContain("push_report_json");
    expect(sql).not.toContain("process.env");
  });
});
