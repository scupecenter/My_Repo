import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SITECONNECT_SETTINGS, resolveSiteConnectSettings, siteConnectAccessAllowed } from './settings.js';
import { canQueueOffline, syncActions, type SiteConnectAction } from './sync.js';

test('defaults: disabled, external channels off, approvals online-only', () => {
  const s = resolveSiteConnectSettings(null);
  assert.equal(s.enabled, false);
  assert.equal(s.connect.whatsappEnabled, false);
  assert.equal(s.connect.smsEnabled, false);
  assert.equal(s.offline.approvalsOnlineOnly, true);
  assert.equal(s.notifications.pushPayloadIdsOnly, true);
  assert.equal(siteConnectAccessAllowed(s), false);
});

test('stored values merge with clamping and unknown keys dropped', () => {
  const s = resolveSiteConnectSettings({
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
  assert.equal(siteConnectAccessAllowed({ ...s, killSwitch: true }), false);
  assert.deepEqual(resolveSiteConnectSettings(undefined), DEFAULT_SITECONNECT_SETTINGS);
});

test('sync keeps group order, blocks after refusal, never queues approvals', async () => {
  const rows = new Map<string, SiteConnectAction>();
  const mk = (id: string, kind: string, groupId: string, createdAt: string): SiteConnectAction => ({
    id, kind, groupId, label: id, createdAt, state: 'waiting', tries: 0,
  });
  for (const a of [
    mk('1', 'snag_photo', 'g1', '2026-12-06T00:00:01Z'),
    mk('2', 'snag_submit', 'g1', '2026-12-06T00:00:02Z'),
    mk('3', 'approval_decide', 'g2', '2026-12-06T00:00:03Z'),
  ]) rows.set(a.id, a);
  const store = {
    list: async () => [...rows.values()],
    put: async (a: SiteConnectAction) => { rows.set(a.id, a); },
  };
  const res = await syncActions(store, async () => ({ kind: 'refused', reason: 'no', message: 'refused' }));
  assert.equal(res.sent, 0);
  assert.equal(rows.get('1')?.state, 'attention');
  assert.equal(rows.get('2')?.reason, 'earlier_failed');
  assert.equal(rows.get('3')?.reason, 'online_only');
  assert.equal(canQueueOffline('approval_decide'), false);
  assert.equal(canQueueOffline('snag_photo'), true);
});
