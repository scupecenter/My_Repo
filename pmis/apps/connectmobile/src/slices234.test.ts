import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings } from './settings.js';
import { canRegisterDevice, homeScreenFor, idleLockAt, unlockMethods, type DeviceRegistration } from './shell.js';
import { evictable, mayStore, syncAllowedOn, type BriefcaseState } from './offline.js';
import { idsOnlyPayload, realtimeFor, shouldDeliver } from './push.js';

const ON = resolveConnectMobileSettings({ enabled: true });
const dev = (n: number): DeviceRegistration[] =>
  Array.from({ length: n }, (_, i) => ({
    deviceId: `d${i}`, platform: 'android', installId: `i${i}`, pushToken: null,
    attested: false, createdAt: '2026-12-01T00:00:00Z', lastSeenAt: '2026-12-01T00:00:00Z',
  }));

test('shell: disabled app routes to killed; device cap refuses at the limit', () => {
  assert.equal(homeScreenFor({ kind: 'active', deviceId: 'd', userId: 'u' }, ON), 'home');
  assert.equal(homeScreenFor({ kind: 'active', deviceId: 'd', userId: 'u' }, { ...ON, killSwitch: true }), 'killed');
  // Connect restore: an enabled connector (packages 6/9) lands on connect, off stays home, kill switch wins.
  assert.equal(homeScreenFor({ kind: 'active', deviceId: 'd', userId: 'u' }, ON, { states: { custom: { enabled: true } }, lang: 'en' }), 'connect');
  assert.equal(homeScreenFor({ kind: 'active', deviceId: 'd', userId: 'u' }, ON, { states: { custom: { enabled: false } }, lang: 'en' }), 'home');
  assert.equal(homeScreenFor({ kind: 'active', deviceId: 'd', userId: 'u' }, { ...ON, killSwitch: true }, { states: { custom: { enabled: true } }, lang: 'en' }), 'killed');
  assert.deepEqual(canRegisterDevice(ON, dev(0)), { ok: true });
  assert.deepEqual(canRegisterDevice(ON, dev(ON.auth.maxDevicesPerUser)), { ok: false, reason: 'device_limit' });
  assert.deepEqual(canRegisterDevice({ ...ON, enabled: false }, dev(0)), { ok: false, reason: 'disabled' });
  assert.deepEqual(unlockMethods(resolveConnectMobileSettings({ enabled: true, auth: { biometricRequired: true, pinFallbackAllowed: false } })), ['biometric']);
  assert.equal(idleLockAt(ON, '2026-12-08T10:00:00Z'), new Date(Date.parse('2026-12-08T10:00:00Z') + ON.auth.sessionIdleLockMinutes * 60000).toISOString());
});

test('offline: briefcase respects enabled, attachment policy and budget; horizon eviction', () => {
  const s = resolveConnectMobileSettings({ enabled: true, offline: { enabled: true, attachmentPolicy: 'thumbnails', maxBriefcaseMb: 1 } });
  const state: BriefcaseState = { entries: [], totalBytes: 0 };
  const e = { kind: 'site', id: '1', version: 'v1', fetchedAt: '2026-12-01T00:00:00Z', sizeBytes: 100, attachmentLevel: 'full' as const };
  assert.deepEqual(mayStore(s, e, state), { ok: false, reason: 'attachments_off' });
  assert.deepEqual(mayStore(s, { ...e, attachmentLevel: 'thumbnails' }, state), { ok: true });
  assert.deepEqual(mayStore(s, { ...e, attachmentLevel: 'none', sizeBytes: 17 * 1024 * 1024 }, state), { ok: false, reason: 'over_budget' });
  assert.deepEqual(mayStore({ ...s, offline: { ...s.offline, enabled: false } }, { ...e, attachmentLevel: 'none' }, state), { ok: false, reason: 'offline_off' });
  const old: BriefcaseState = { entries: [{ ...e, attachmentLevel: 'none', fetchedAt: '2026-11-01T00:00:00Z' }], totalBytes: 100 };
  assert.equal(evictable(s, old, '2026-12-08T00:00:00Z').length, 1);
  assert.equal(evictable(s, old, '2026-11-01T12:00:00Z').length, 0);
  assert.equal(syncAllowedOn(s, 'cellular'), true);
  assert.equal(syncAllowedOn(resolveConnectMobileSettings({ enabled: true, offline: { enabled: true, wifiOnlySync: true } }), 'cellular'), false);
  assert.equal(syncAllowedOn(s, 'none'), false);
});

test('push: IDs-only payload, quiet hours, kill switch, realtime fallback', () => {
  assert.deepEqual(idsOnlyPayload({ type: 'approval', entityId: '1', routeId: 'approvals' }), { type: 'approval', entityId: '1', routeId: 'approvals' });
  assert.equal(idsOnlyPayload({ type: 'a', entityId: '1', routeId: 'r', title: 'leak' }), null);
  const s = resolveConnectMobileSettings({ enabled: true, notifications: { pushEnabled: true, quietHoursEnabled: true } });
  assert.equal(shouldDeliver(s, '12:00', '22:00', '07:00'), true);
  assert.equal(shouldDeliver(s, '23:30', '22:00', '07:00'), false);
  assert.equal(shouldDeliver(s, '23:30'), true);
  assert.equal(shouldDeliver({ ...s, killSwitch: true }, '12:00'), false);
  assert.equal(realtimeFor(s, true), 'live');
  assert.equal(realtimeFor(s, false), 'push_only');
  assert.equal(realtimeFor({ ...s, killSwitch: true }, true), 'off');
  assert.equal(DEFAULT_CONNECT_MOBILE_SETTINGS.notifications.pushEnabled, true);
  assert.equal(DEFAULT_CONNECT_MOBILE_SETTINGS.enabled, false);
});
