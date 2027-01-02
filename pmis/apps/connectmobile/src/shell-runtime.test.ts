import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveConnectMobileSettings } from './settings.js';
import {
  createConnectMobileShellRuntime,
  type ConnectMobileShellInput,
} from './shell-runtime.js';

const baseInput = (
  overrides: Partial<ConnectMobileShellInput> = {},
): ConnectMobileShellInput => ({
  settings: resolveConnectMobileSettings({ enabled: true }),
  sessionState: { kind: 'active', deviceId: 'device-1', userId: 'user-1' },
  mobileSession: {
    role: 'SITE_ENG',
    companyId: null,
    assignedRecordIds: [],
    revoked: false,
    companySuspended: false,
    workOrderClosed: false,
  },
  now: '2027-01-02T10:00:00.000Z',
  locale: 'en',
  lastActiveAt: '2027-01-02T09:50:00.000Z',
  existingDevices: [],
  network: 'wifi',
  socketUp: true,
  localHourMinute: '12:00',
  ...overrides,
});

test('shell runtime: minimal live input composes shell, sync, push and bearer decisions', () => {
  const runtime = createConnectMobileShellRuntime(baseInput());

  assert.equal(runtime.accessAllowed, true);
  assert.equal(runtime.shell.homeScreen, 'home');
  assert.deepEqual(runtime.shell.canRegisterDevice, { ok: true });
  assert.deepEqual(runtime.shell.unlockMethods, ['pin']);
  assert.equal(runtime.shell.idleLockAt, '2027-01-02T10:05:00.000Z');

  // Omitted optional sections are reported as absent, never fabricated.
  assert.equal(runtime.ai.draftDiff, null);
  assert.equal(runtime.ai.draftSavePlan, null);
  assert.equal(runtime.ai.capture, null);
  assert.equal(runtime.ai.approval, null);
  assert.equal(runtime.ai.operations, null);
  assert.equal(runtime.ai.cachedRead, null);
  assert.equal(runtime.ai.notification, null);
  assert.equal(runtime.ai.deviceSecurity, null);
  assert.equal(runtime.ai.deepLink, null);
  assert.deepEqual(runtime.ai.offlineSync, {
    order: [],
    conflicts: [],
    silentOverwrite: false,
    report: { willSync: 0, heldForReview: 0 },
  });

  assert.equal(runtime.fieldLink.labels.title, 'Field clock-in');
  assert.equal(runtime.fieldLink.config.enabled, false);
  assert.equal(runtime.fieldLink.evaluation, null);
  assert.equal(runtime.fieldLink.queuedAction, null);

  assert.equal(runtime.attendance.labels.title, 'Attendance');
  assert.equal(runtime.attendance.evaluation, null);
  assert.equal(runtime.attendance.queuedAction, null);
  assert.equal(runtime.attendance.queueable, null);
  assert.equal(runtime.attendance.sendOutcome, null);
  assert.deepEqual(runtime.attendance.notifications, []);

  // Bearer write scope is off by default: every write door refuses by name.
  assert.equal(runtime.bearer.scope, 'connect-mobile.write');
  assert.equal(runtime.bearer.write, null);
  assert.deepEqual(runtime.bearer.sync, {
    ok: false,
    audit: 'connect_mobile.bearer.refused',
    reason: 'scope_off',
  });
  assert.deepEqual(runtime.bearer.pushRegister, runtime.bearer.sync);
  assert.deepEqual(runtime.bearer.pushUnregister, runtime.bearer.sync);

  assert.equal(runtime.deviceAcceptance, null);
  assert.deepEqual(runtime.sync, {
    allowedOnNetwork: true,
    actionsPath: '/connect-mobile/sync/actions',
  });
  assert.equal(runtime.portal, null);
  assert.deepEqual(runtime.push, {
    registerPath: '/connect-mobile/push/register',
    unregisterPath: '/connect-mobile/push/unregister',
    payload: null,
    deliverNow: true,
    realtime: 'live',
  });

  // No role section: only the settings derived from the contract come back.
  assert.deepEqual(runtime.role, {
    settings: {
      fieldInternalEnabled: false,
      contractorExternalEnabled: false,
      leadersReviewersEnabled: false,
      executiveEnabled: false,
      offlineEnabled: false,
      qcGeofenceEnabled: false,
      executivePulseEnabled: false,
      maxListItems: 25,
    },
  });
  assert.equal(runtime.admin, null);
});

test('shell runtime: kill switch and offline state are reported, not widened', () => {
  const runtime = createConnectMobileShellRuntime(baseInput({
    settings: resolveConnectMobileSettings({
      enabled: true,
      killSwitch: true,
      bearer: { writeScopeEnabled: true },
    }),
    locale: 'ar',
    network: 'none',
    socketUp: false,
    localHourMinute: '23:30',
    quietFrom: '22:00',
    quietTo: '07:00',
    bearerWrite: { method: 'POST', path: '/connect-mobile/sync/actions' },
    pushPayload: { type: 'approval', entityId: '1', routeId: 'approvals', title: 'leak' },
  }));

  assert.equal(runtime.accessAllowed, false);
  assert.equal(runtime.shell.homeScreen, 'killed');
  assert.deepEqual(runtime.shell.canRegisterDevice, { ok: false, reason: 'kill_switch' });
  assert.equal(runtime.fieldLink.labels.title, 'تسجيل حضور ميداني');
  assert.equal(runtime.sync.allowedOnNetwork, false);
  assert.equal(runtime.push.deliverNow, false);
  assert.equal(runtime.push.realtime, 'off');
  // A payload carrying content beyond ids is dropped whole.
  assert.equal(runtime.push.payload, null);
  // The kill switch is named before the (enabled) bearer scope is consulted.
  assert.deepEqual(runtime.bearer.write, {
    ok: false,
    audit: 'connect_mobile.bearer.refused',
    reason: 'kill_switch',
  });
});

test('shell runtime: enabled bearer scope and offline queue compose through the rules', () => {
  const runtime = createConnectMobileShellRuntime(baseInput({
    settings: resolveConnectMobileSettings({
      enabled: true,
      bearer: { writeScopeEnabled: true },
    }),
    bearerWrite: { method: 'POST', path: '/connect-mobile/sync/actions' },
    pushPayload: { type: 'approval', entityId: '1', routeId: 'approvals' },
    offlineQueue: [
      {
        itemId: 'low', kind: 'note', priority: 1,
        createdAt: '2027-01-02T08:00:00.000Z', encryptedAtRest: true,
      },
      {
        itemId: 'conflicted', kind: 'record_edit', priority: 5,
        createdAt: '2027-01-02T08:05:00.000Z', baseVersion: 'v1', encryptedAtRest: true,
      },
      {
        itemId: 'mid', kind: 'photo', priority: 3,
        createdAt: '2027-01-02T08:10:00.000Z', encryptedAtRest: true,
      },
    ],
    serverVersions: { conflicted: 'v2' },
  }));

  assert.deepEqual(runtime.bearer.write, { ok: true, audit: 'connect_mobile.bearer.write' });
  assert.deepEqual(runtime.bearer.pushRegister, runtime.bearer.write);
  assert.deepEqual(runtime.push.payload, {
    type: 'approval', entityId: '1', routeId: 'approvals',
  });
  // Priority order for syncable items; the moved server version is held for
  // manual review instead of being silently overwritten.
  assert.deepEqual(runtime.ai.offlineSync, {
    order: ['mid', 'low'],
    conflicts: [{
      itemId: 'conflicted', baseVersion: 'v1', serverVersion: 'v2',
      resolution: 'manual_review',
    }],
    silentOverwrite: false,
    report: { willSync: 2, heldForReview: 1 },
  });
});
