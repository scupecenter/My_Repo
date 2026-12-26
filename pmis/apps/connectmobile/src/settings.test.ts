import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_CONNECT_MOBILE_SETTINGS, resolveConnectMobileSettings, connectMobileAccessAllowed } from './settings.js';
import { canQueueOffline, syncActions, type ConnectMobileAction } from './sync.js';
import { CONNECT_MOBILE_MARKETPLACE_CARDS } from './marketplace.js';
import { resolveConflict } from './offline.js';

test('defaults: disabled, external channels off, approvals online-only', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.enabled, false);
  assert.equal(s.connect.whatsappEnabled, false);
  assert.equal(s.connect.smsEnabled, false);
  assert.equal(s.offline.approvalsOnlineOnly, true);
  assert.equal(s.notifications.pushPayloadIdsOnly, true);
  assert.equal(connectMobileAccessAllowed(s), false);
  assert.equal(s.installPrompt, true);
  assert.equal(s.distribution.wrapper, 'capacitor');
  assert.equal(s.distribution.androidCapacitor, true);
  assert.equal(s.distribution.iosCapacitor, true);
  assert.equal(s.bearer.writeScopeEnabled, false);
  assert.equal(s.location.trackingMode, 'off');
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
  assert.equal(s.connect.callsEnabled, false);
  assert.equal(s.connect.videoCallsEnabled, false);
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

test('wrapper is locked to Capacitor and every section resolves from stored values', () => {
  const s = resolveConnectMobileSettings({
    killSwitch: true,
    installPrompt: false,
    distribution: { wrapper: 'twa', androidCapacitor: false, updateChannel: 'beta' },
    connect: { whatsappEnabled: true },
    employee: { weatherEnabled: false },
    capture: { gpsStampRequired: true },
    location: { trackingMode: 'shift' },
    accessibility: { rtlEnabled: false },
    lifecycle: { maintenanceMode: true },
    bearer: { writeScopeEnabled: true },
  });
  assert.equal(s.distribution.wrapper, 'capacitor');
  assert.equal(s.distribution.androidCapacitor, false);
  assert.equal(s.distribution.updateChannel, 'beta');
  assert.equal(s.killSwitch, true);
  assert.equal(s.connect.whatsappEnabled, true);
  assert.equal(s.employee.weatherEnabled, false);
  assert.equal(s.capture.gpsStampRequired, true);
  assert.equal(s.location.trackingMode, 'shift');
  assert.equal(s.accessibility.rtlEnabled, false);
  assert.equal(s.lifecycle.maintenanceMode, true);
  assert.equal(s.bearer.writeScopeEnabled, true);
});

test('release: Android signing off by default, card states built/test, metadata only', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.release.android.signingEnabled, false);
  assert.equal(s.release.marketplace.androidState, 'test');
  assert.equal(s.release.marketplace.iosState, 'built');
  const bad = resolveConnectMobileSettings({
    release: {
      android: { signingEnabled: true },
      version: { versionCode: 0, updatePromptMode: 'nag' },
      marketplace: { iosState: 'unknown-state' },
    },
  });
  assert.equal(bad.release.android.signingEnabled, true);
  assert.equal(bad.release.version.versionCode, 1);
  assert.equal(bad.release.version.updatePromptMode, 'optional');
  assert.equal(bad.release.marketplace.iosState, 'built');
});

test('server address + push provider placeholders default off and validate https', () => {
  const s = resolveConnectMobileSettings({});
  assert.equal(s.server.productionUrl, '');
  assert.equal(s.server.apiPath, '/api/v1');
  assert.equal(s.server.runtimeOverrideEnabled, false);
  assert.equal(s.notifications.fcmEnabled, false);
  assert.equal(s.notifications.apnsEnabled, false);
  const ok = resolveConnectMobileSettings({ server: { productionUrl: 'https://pmis.example.com/', apiPath: '/api/v1/' } });
  assert.equal(ok.server.productionUrl, 'https://pmis.example.com');
  const bad = resolveConnectMobileSettings({ server: { productionUrl: 'http://pmis.example.com' } });
  assert.equal(bad.server.productionUrl, '');
});

test('offline conflict rule: manual review by default, auto-resolve off, both kept, notified', () => {
  const s = resolveConnectMobileSettings(null);
  assert.deepEqual(s.offline.conflictRule, {
    rule: 'manual_review', autoResolve: false, keepBothVersions: true, notifyOnConflict: true,
  });
  const local = { version: 'l1', updatedAt: '2026-12-12T10:00:00Z' };
  const server = { version: 's1', updatedAt: '2026-12-12T09:00:00Z' };
  assert.deepEqual(resolveConflict(s, local, server), {
    decision: 'manual_review', winner: null, keepBothVersions: true, notify: true, autoResolved: false,
  });
  // A non-manual rule alone never auto-resolves while autoResolve is off.
  const ruleOnly = resolveConnectMobileSettings({ offline: { conflictRule: { rule: 'server_wins' } } });
  assert.equal(resolveConflict(ruleOnly, local, server).decision, 'manual_review');
  // An unknown rule falls back to manual review.
  const bad = resolveConnectMobileSettings({ offline: { conflictRule: { rule: 'coin_flip', autoResolve: true } } });
  assert.equal(bad.offline.conflictRule.rule, 'manual_review');
  assert.equal(resolveConflict(bad, local, server).autoResolved, false);
});

test('offline conflict rule: admin-enabled auto rules settle, ties stay manual', () => {
  const local = { version: 'l1', updatedAt: '2026-12-12T10:00:00Z' };
  const server = { version: 's1', updatedAt: '2026-12-12T09:00:00Z' };
  const mk = (conflictRule: Record<string, unknown>) =>
    resolveConnectMobileSettings({ offline: { conflictRule: { autoResolve: true, ...conflictRule } } });
  assert.deepEqual(resolveConflict(mk({ rule: 'server_wins' }), local, server), {
    decision: 'server_wins', winner: 'server', keepBothVersions: true, notify: true, autoResolved: true,
  });
  assert.equal(resolveConflict(mk({ rule: 'client_wins' }), local, server).winner, 'local');
  assert.equal(resolveConflict(mk({ rule: 'last_write_wins' }), local, server).winner, 'local');
  assert.equal(
    resolveConflict(mk({ rule: 'last_write_wins' }), server, local).winner, 'server');
  // Tie or unreadable timestamp: never guess, hold for manual review with both kept.
  const tie = resolveConflict(mk({ rule: 'last_write_wins', keepBothVersions: false }), local, { ...server, updatedAt: local.updatedAt });
  assert.deepEqual(tie, {
    decision: 'manual_review', winner: null, keepBothVersions: true, notify: true, autoResolved: false,
  });
  assert.equal(
    resolveConflict(mk({ rule: 'last_write_wins' }), { version: 'l', updatedAt: 'not-a-date' }, server).decision,
    'manual_review');
  // keepBothVersions / notifyOnConflict are honoured on an automatic settlement.
  const quiet = resolveConflict(
    mk({ rule: 'server_wins', keepBothVersions: false, notifyOnConflict: false }), local, server);
  assert.equal(quiet.keepBothVersions, false);
  assert.equal(quiet.notify, false);
});

test('release key generation: off by default, resolver whitelists and clamps', () => {
  const s = resolveConnectMobileSettings(null);
  assert.deepEqual(s.release.android.keyGeneration, {
    enabled: false, keySizeBits: 4096, validityYears: 25,
    notifyOnGenerate: false, lastGeneratedAt: '', lastFingerprint: '',
    lastSerial: '', source: '', persisted: false, persistedAt: '',
  });
  const on = resolveConnectMobileSettings({
    release: { android: { keyGeneration: {
      enabled: true, keySizeBits: '3072', validityYears: 99, notifyOnGenerate: true,
      lastGeneratedAt: ' 2026-12-12T10:00:00Z ', lastFingerprint: ' AA:BB ',
      lastSerial: ' 01:02 ', source: 'imported', persisted: true,
    } } },
  });
  assert.deepEqual(on.release.android.keyGeneration, {
    enabled: true, keySizeBits: 3072, validityYears: 50,
    notifyOnGenerate: true, lastGeneratedAt: '2026-12-12T10:00:00Z', lastFingerprint: 'AA:BB',
    lastSerial: '01:02', source: 'imported', persisted: true, persistedAt: '',
  });
  const bad = resolveConnectMobileSettings({
    release: { android: { keyGeneration: {
      enabled: 'yes', keySizeBits: 1024, validityYears: 0, notifyOnGenerate: 1,
      lastGeneratedAt: 42, lastFingerprint: null,
      lastSerial: 7, source: 'copied', persisted: 'yes',
    } } },
  });
  assert.deepEqual(bad.release.android.keyGeneration, {
    enabled: false, keySizeBits: 4096, validityYears: 1,
    notifyOnGenerate: false, lastGeneratedAt: '', lastFingerprint: '',
    lastSerial: '', source: '', persisted: false, persistedAt: '',
  });
  const junk = resolveConnectMobileSettings({ release: { android: { keyGeneration: 'on' } } });
  assert.deepEqual(junk.release.android.keyGeneration, s.release.android.keyGeneration);
});

test('push keys, google-services and iOS signing are activation-only settings, OFF by default', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.notifications.fcmEnabled, false);
  assert.equal(s.notifications.apnsEnabled, false);
  assert.deepEqual(s.notifications.googleServices, { configured: false, projectId: '', packageName: '', uploadedAt: '' });
  assert.equal(s.release.ios.signingEnabled, false);
  assert.equal(s.release.ios.signingStyle, 'manual');
  assert.deepEqual(s.release.ios.certificate, { configured: false, fingerprint: '', expiresAt: '', uploadedAt: '' });
  assert.deepEqual(s.release.ios.provisioningProfile, { configured: false, name: '', expiresAt: '', uploadedAt: '' });
  const on = resolveConnectMobileSettings({
    notifications: { googleServices: { configured: true, projectId: 'proj-1', packageName: 'app.sham.connect', uploadedAt: '2026-12-19T00:00:00Z' } },
    release: { ios: { signingEnabled: true, teamId: 'TEAM123456', signingStyle: 'automatic',
      certificate: { configured: true, fingerprint: 'ab'.repeat(32), expiresAt: '2027-12-19T00:00:00Z', uploadedAt: '2026-12-19T00:00:00Z' },
      provisioningProfile: { configured: true, name: 'Connect Mobile', expiresAt: '2027-12-19T00:00:00Z', uploadedAt: '2026-12-19T00:00:00Z' } } },
  });
  assert.equal(on.notifications.googleServices.configured, true);
  assert.equal(on.notifications.googleServices.projectId, 'proj-1');
  assert.equal(on.release.ios.signingEnabled, true);
  assert.equal(on.release.ios.signingStyle, 'automatic');
  assert.equal(on.release.ios.certificate.configured, true);
  assert.equal(on.release.ios.provisioningProfile.name, 'Connect Mobile');
  const junk = resolveConnectMobileSettings({ notifications: { googleServices: 'x' }, release: { ios: { signingStyle: 'bogus', certificate: 7 } } });
  assert.deepEqual(junk.notifications.googleServices, s.notifications.googleServices);
  assert.equal(junk.release.ios.signingStyle, 'manual');
  assert.deepEqual(junk.release.ios.certificate, s.release.ios.certificate);
});

test('white-label branding is off by default and junk colours/styles fall back', () => {
  const s = resolveConnectMobileSettings(null);
  assert.deepEqual(s.branding, {
    enabled: false, appNameEn: '', appNameAr: '', shortNameEn: '', shortNameAr: '',
    primaryColor: '', accentColor: '', backgroundColor: '', splashColor: '',
    iconBackgroundColor: '', statusBarStyle: 'default',
  });
  const on = resolveConnectMobileSettings({
    branding: {
      enabled: true, appNameEn: 'Acme Connect', appNameAr: 'أكمي كونكت',
      shortNameEn: 'Acme', shortNameAr: 'أكمي', primaryColor: '#12545C',
      accentColor: '#c8a24a', backgroundColor: '#ffffff', splashColor: '#0b2e35',
      iconBackgroundColor: '#12545c', statusBarStyle: 'light',
    },
  });
  assert.equal(on.branding.enabled, true);
  assert.equal(on.branding.appNameAr, 'أكمي كونكت');
  assert.equal(on.branding.primaryColor, '#12545c');
  assert.equal(on.branding.statusBarStyle, 'light');
  const junk = resolveConnectMobileSettings({
    branding: { enabled: 'yes', primaryColor: 'red', splashColor: '#12345', statusBarStyle: 'neon' },
  });
  assert.deepEqual(junk.branding, s.branding);
});

test('role interfaces: all four off by default, tabs and start routes confined to the role', async () => {
  const { resolveMobileRoleInterfaces, DEFAULT_MOBILE_ROLE_INTERFACES } = await import('./settings.js');
  const s = resolveConnectMobileSettings(null);
  assert.deepEqual(s.interfaces, DEFAULT_MOBILE_ROLE_INTERFACES);
  for (const role of ['field', 'contractor', 'reviewer', 'executive'] as const) {
    assert.equal(s.interfaces[role].enabled, false, role);
  }
  assert.equal(s.interfaces.field.startRoute, '/field');
  assert.equal(s.interfaces.contractor.startRoute, '/portal');
  assert.equal(s.interfaces.reviewer.startRoute, '/approvals');
  assert.equal(s.interfaces.executive.startRoute, '/dashboard');
  assert.equal(s.interfaces.executive.executivePulse, true);
  assert.equal(s.interfaces.field.geofenceQcEnabled, true);
  assert.equal(s.interfaces.field.offlineEnabled, true);
  const bad = resolveMobileRoleInterfaces({
    field: { enabled: true, tabOrder: ['approvals', 'inbox', 'inbox', 'bogus'], startRoute: '/admin/settings', offlineEnabled: true, executivePulse: true },
    contractor: { enabled: true, executivePulse: true },
    reviewer: { enabled: true, offlineEnabled: true, executivePulse: true },
    executive: { enabled: true, offlineEnabled: true },
    bogusRole: { enabled: true },
  });
  assert.deepEqual(bad.field.tabOrder, ['inbox']);
  assert.equal(bad.field.startRoute, '/field');
  // Higher-role data never widens a lower interface.
  assert.equal(bad.field.executivePulse, false);
  assert.equal(bad.contractor.executivePulse, false);
  assert.equal(bad.reviewer.executivePulse, false);
  assert.equal(bad.reviewer.offlineEnabled, false);
  assert.equal(bad.executive.offlineEnabled, false);
  assert.equal('bogusRole' in bad, false);
  const stored = resolveConnectMobileSettings({ interfaces: { executive: { enabled: true, tabOrder: 'inbox, dashboard' } } });
  assert.equal(stored.interfaces.executive.enabled, true);
  assert.deepEqual(stored.interfaces.executive.tabOrder, ['inbox', 'dashboard']);
  assert.equal(stored.interfaces.field.enabled, false);
});
