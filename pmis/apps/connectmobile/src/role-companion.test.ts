import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ROLE_COMPANION_DEFAULTS,
  buildPushAlert,
  canDecideApproval,
  contractorCanSee,
  decideEnqueue,
  executivePulseVisible,
  flushableEntries,
  makeIdempotencyKey,
  pushContainsSensitiveContent,
  resolveInterface,
  roleCompanionSettingsFromContract,
  shortList,
  validateCapture,
  type MobileSession,
  type OfflineEntry,
  type RoleCompanionSettings,
} from './role-companion.js';
import { resolveMobileRoleInterfaces } from './settings.js';

const ON: RoleCompanionSettings = {
  fieldInternalEnabled: true,
  contractorExternalEnabled: true,
  leadersReviewersEnabled: true,
  executiveEnabled: true,
  offlineEnabled: true,
  qcGeofenceEnabled: true,
  executivePulseEnabled: true,
  maxListItems: 25,
};

function session(partial: Partial<MobileSession>): MobileSession {
  return {
    role: 'SITE_ENG',
    companyId: null,
    assignedRecordIds: [],
    revoked: false,
    companySuspended: false,
    workOrderClosed: false,
    ...partial,
  };
}

test('all four interfaces are OFF until activated (item 110)', () => {
  for (const role of [
    'SITE_ENG',
    'CONTRACTOR_TEAM_LEADER',
    'CW_TL',
    'PM',
  ] as const) {
    const resolved = resolveInterface(session({ role }), ROLE_COMPANION_DEFAULTS);
    assert.equal(resolved.ok, false);
  }
});

test('automatic routing to the 4 role interfaces (item 105)', () => {
  const cases = [
    ['SITE_ENG', 'field_internal'],
    ['FIELD_TEAM_LEADER', 'field_internal'],
    ['CONTRACTOR_TEAM_LEADER', 'contractor_external'],
    ['CW_TL', 'leaders_reviewers'],
    ['TE_TL', 'leaders_reviewers'],
    ['QC_GENERAL', 'leaders_reviewers'],
    ['QA_ASSURANCE', 'leaders_reviewers'],
    ['PM', 'executive'],
    ['PMO_MANAGER', 'executive'],
    ['SPONSOR', 'executive'],
    ['STEERING', 'executive'],
  ] as const;
  for (const [role, expected] of cases) {
    const resolved = resolveInterface(session({ role }), ON);
    assert.equal(resolved.ok, true, role);
    if (resolved.ok) assert.equal(resolved.interfaceId, expected, role);
  }
});

test('contractor A cannot see contractor B records (items 105, 113)', () => {
  const a = session({
    role: 'CONTRACTOR_TEAM_LEADER',
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  assert.equal(contractorCanSee(a, { id: 'task-1', companyId: 'company-a' }), true);
  assert.equal(contractorCanSee(a, { id: 'task-1', companyId: 'company-b' }), false);
  assert.equal(contractorCanSee(a, { id: 'task-2', companyId: 'company-a' }), false);
});

test('offline entry applies exactly once and stops after revoke (items 108, 113)', () => {
  const contractor = session({
    role: 'CONTRACTOR_TEAM_LEADER',
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  const entry: OfflineEntry = {
    idempotencyKey: makeIdempotencyKey('dev-1', 'task-1', 'submit', 1),
    recordId: 'task-1',
    companyId: 'company-a',
    action: 'submit',
    queuedAt: '2026-12-25T00:00:00.000Z',
  };
  assert.deepEqual(decideEnqueue(contractor, ON, [], entry), { ok: true });
  assert.deepEqual(decideEnqueue(contractor, ON, [entry], entry), {
    ok: false,
    reason: 'duplicate',
  });
  assert.equal(flushableEntries(contractor, [entry, entry]).length, 1);
  const revoked = session({ ...contractor, revoked: true });
  assert.deepEqual(decideEnqueue(revoked, ON, [], entry), {
    ok: false,
    reason: 'locked',
  });
  assert.equal(flushableEntries(revoked, [entry]).length, 0);
  const closed = session({ ...contractor, workOrderClosed: true });
  assert.equal(flushableEntries(closed, [entry]).length, 0);
});

test('push carries identifiers only, no sensitive content (item 109)', () => {
  const alert = buildPushAlert('approval', 'rec-9');
  assert.equal(pushContainsSensitiveContent(alert), false);
  assert.equal(
    pushContainsSensitiveContent({ ...alert, title: 'secret amount' }),
    true,
  );
});

test('camera capture needs GPS, timestamp and authorized record (item 107)', () => {
  const contractor = session({
    role: 'CONTRACTOR_TEAM_LEADER',
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  const stamp = {
    recordId: 'task-1',
    latitude: 32.9,
    longitude: 13.18,
    capturedAt: '2026-12-25T00:00:00.000Z',
  };
  assert.equal(validateCapture(contractor, stamp, 'company-a'), true);
  assert.equal(validateCapture(contractor, stamp, 'company-b'), false);
  assert.equal(
    validateCapture(contractor, { ...stamp, latitude: 999 }, 'company-a'),
    false,
  );
});

test('short lists stay light (item 107)', () => {
  assert.equal(shortList(Array.from({ length: 80 }, (_, i) => i), ON).length, 25);
});

test('executive pulse and MFA/step-up approval (items 114, 116)', () => {
  const pm = session({ role: 'PM' });
  assert.equal(executivePulseVisible(pm, ON), true);
  assert.equal(
    executivePulseVisible(pm, { ...ON, executivePulseEnabled: false }),
    false,
  );
  assert.equal(
    canDecideApproval({
      session: pm,
      settings: ON,
      action: 'approve',
      stepUpVerified: false,
    }),
    false,
  );
  assert.equal(
    canDecideApproval({
      session: pm,
      settings: ON,
      action: 'approve',
      stepUpVerified: true,
    }),
    true,
  );
  const contractor = session({ role: 'CONTRACTOR_TEAM_LEADER' });
  assert.equal(
    canDecideApproval({
      session: contractor,
      settings: ON,
      action: 'approve',
      stepUpVerified: true,
    }),
    false,
  );
});

test('gates derive from the one settings contract, off until enabled (item 110)', () => {
  const off = roleCompanionSettingsFromContract(resolveMobileRoleInterfaces(undefined));
  assert.deepEqual(
    [
      off.fieldInternalEnabled,
      off.contractorExternalEnabled,
      off.leadersReviewersEnabled,
      off.executiveEnabled,
      off.offlineEnabled,
      off.qcGeofenceEnabled,
      off.executivePulseEnabled,
    ],
    [false, false, false, false, false, false, false],
  );
  const on = roleCompanionSettingsFromContract(
    resolveMobileRoleInterfaces({
      field: { enabled: true, offlineEnabled: true, geofenceQcEnabled: true },
      executive: { enabled: true, executivePulse: true, offlineEnabled: true },
    }),
  );
  assert.equal(on.fieldInternalEnabled, true);
  assert.equal(on.offlineEnabled, true);
  assert.equal(on.qcGeofenceEnabled, true);
  assert.equal(on.executivePulseEnabled, true);
  assert.equal(on.contractorExternalEnabled, false);
  // A sub-switch inside a disabled interface never turns anything on.
  const subOnly = roleCompanionSettingsFromContract(
    resolveMobileRoleInterfaces({
      field: { enabled: false, offlineEnabled: true, geofenceQcEnabled: true },
    }),
  );
  assert.equal(subOnly.offlineEnabled, false);
  assert.equal(subOnly.qcGeofenceEnabled, false);
});
