import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings, connectMobileAccessAllowed } from './settings.js';
import { canQueueOffline, syncActions, type ConnectMobileAction } from './sync.js';
import { CONNECT_MOBILE_MARKETPLACE_CARDS } from './marketplace.js';

test('defaults: disabled, external channels off, approvals online-only', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.enabled, false);
  assert.equal(s.connect.whatsappEnabled, false);
  assert.equal(s.connect.smsEnabled, false);
  assert.equal(s.offline.approvalsOnlineOnly, true);
  assert.equal(s.notifications.pushPayloadIdsOnly, true);
  assert.equal(connectMobileAccessAllowed(s), false);
});

test('stored values merge with clamping and unknown keys dropped', () => {
  const s = resolveConnectMobileSettings({
    enabled: true,
    bogus: 1,
    auth: { maxDevicesPerUser: 99 },
    offline: { approvalsOnlineOnly: false, briefcaseHorizonDays: 0 },
  });
  assert.equal(s.enabled, true);
  assert.equal(s.auth.maxDevicesPerUser, 10);
  assert.equal(s.offline.briefcaseHorizonDays, 1);
  assert.equal(s.offline.approvalsOnlineOnly, true);
  assert.equal('bogus' in s, false);
  assert.equal(connectMobileAccessAllowed({ ...s, killSwitch: true }), false);
  assert.deepEqual(resolveConnectMobileSettings(undefined), DEFAULT_CONNECT_MOBILE_SETTINGS);
});

test('sync keeps group order, blocks after refusal, never queues approvals', async () => {
  const rows = new Map<string, ConnectMobileAction>();
  const mk = (id: string, kind: string, groupId: string, createdAt: string): ConnectMobileAction => ({
    id, kind, groupId, label: id, createdAt, state: 'waiting', tries: 0,
  });
  for (const a of [
    mk('1', 'snag_photo', 'g1', '2026-12-06T00:00:01Z'),
    mk('2', 'snag_submit', 'g1', '2026-12-06T00:00:02Z'),
    mk('3', 'approval_decide', 'g2', '2026-12-06T00:00:03Z'),
  ]) rows.set(a.id, a);
  const store = {
    list: async () => [...rows.values()],
    put: async (a: ConnectMobileAction) => { rows.set(a.id, a); },
  };
  const res = await syncActions(store, async () => ({ kind: 'refused', reason: 'no', message: 'refused' }));
  assert.equal(res.sent, 0);
  assert.equal(rows.get('1')?.state, 'attention');
  assert.equal(rows.get('2')?.reason, 'earlier_failed');
  assert.equal(rows.get('3')?.reason, 'online_only');
  assert.equal(canQueueOffline('approval_decide'), false);
  assert.equal(canQueueOffline('snag_photo'), true);
});

test('distribution: marketplace cards with APK/AAB and IPA package types', () => {
  const s = resolveConnectMobileSettings(null);
  assert.deepEqual(s.distribution.androidPackageTypes, ['apk', 'aab']);
  assert.deepEqual(s.distribution.iosPackageTypes, ['ipa']);
  assert.equal(s.distribution.bundleId, 'app.sham.connect');
  assert.deepEqual(
    CONNECT_MOBILE_MARKETPLACE_CARDS.map((c) => c.cardKey),
    ['mobile:connect-mobile-android', 'mobile:connect-mobile-ios'],
  );
  const bad = resolveConnectMobileSettings({ distribution: { androidPackageTypes: ['ipa', 'exe'] } });
  assert.deepEqual(bad.distribution.androidPackageTypes, ['apk', 'aab']);
});

test('mobile feature areas: communication and employee services governed, externals off', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.connect.videoCallsEnabled, true);
  assert.equal(s.connect.meetingsEnabled, true);
  assert.equal(s.employee.tasksEnabled, true);
  assert.equal(s.employee.approvalsEnabled, true);
  assert.equal(s.employee.notificationsInboxEnabled, true);
  assert.equal(s.notifications.centralUnitTopics, true);
  assert.equal(s.connect.whatsappEnabled, false);
  const off = resolveConnectMobileSettings({ employee: { tasksEnabled: false }, notifications: { centralUnitTopics: false } });
  assert.equal(off.employee.tasksEnabled, false);
  assert.equal(off.notifications.centralUnitTopics, true);
});
