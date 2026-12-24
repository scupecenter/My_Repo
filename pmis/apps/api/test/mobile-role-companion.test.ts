import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admitOfflineEntry,
  authorizeExecutiveDecision,
  authorizeMobileRecord,
  interfaceForPrincipal,
  narrowInterfacesForExternal,
  outboxDedupeKey,
  sanitizePushPayload,
  withinQcGeofence,
  type MobilePrincipal,
} from '../src/connect-mobile/mobile-role-companion.rules';

function principal(partial: Partial<MobilePrincipal>): MobilePrincipal {
  return {
    userId: 'user-1',
    roles: ['SITE_ENG'],
    companyId: null,
    assignedRecordIds: [],
    revoked: false,
    companySuspended: false,
    ...partial,
  };
}

test('routing: CW/TE/QC leaders, executive, contractor (items 105, 114)', () => {
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['CW_TL'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['TE_TL'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['QC_GENERAL'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['QA_ASSURANCE'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['PMO_MANAGER'] })),
    'executive',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['SITE_ENG_CW'] })),
    'field_internal',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['STEERING_CHAIR'] })),
    'executive',
  );
  // An external identity is never widened by an internal role.
  assert.equal(
    interfaceForPrincipal(
      principal({ roles: ['CONTRACTOR_TEAM_LEADER', 'PM'] }),
    ),
    'contractor_external',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['PM'], revoked: true })),
    null,
  );
});

test('contractor A/B isolation on company and assignment (item 113)', () => {
  const a = principal({
    roles: ['CONTRACTOR_TEAM_LEADER'],
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  const own = { id: 'task-1', companyId: 'company-a', workOrderClosed: false };
  const otherCompany = { ...own, companyId: 'company-b' };
  const unassigned = { ...own, id: 'task-2' };
  assert.deepEqual(authorizeMobileRecord(a, own, 'write'), { allowed: true });
  assert.deepEqual(authorizeMobileRecord(a, otherCompany, 'read'), {
    allowed: false,
    reason: 'outside_company',
  });
  assert.deepEqual(authorizeMobileRecord(a, unassigned, 'read'), {
    allowed: false,
    reason: 'outside_assignment',
  });
});

test('lock on revoke, suspension and PO/WO close (items 108, 113)', () => {
  const record = { id: 'task-1', companyId: 'company-a', workOrderClosed: true };
  const contractor = principal({
    roles: ['CONTRACTOR_TEAM_LEADER'],
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  assert.deepEqual(authorizeMobileRecord(contractor, record, 'write'), {
    allowed: false,
    reason: 'work_order_closed',
  });
  assert.deepEqual(
    authorizeMobileRecord(
      principal({ ...contractor, companySuspended: true }),
      { ...record, workOrderClosed: false },
      'write',
    ),
    { allowed: false, reason: 'company_suspended' },
  );
});

test('offline admission applies each idempotency key once (item 113)', () => {
  const contractor = principal({
    roles: ['CONTRACTOR_TEAM_LEADER'],
    companyId: 'company-a',
    assignedRecordIds: ['task-1'],
  });
  const record = { id: 'task-1', companyId: 'company-a', workOrderClosed: false };
  const applied = new Set<string>(['key-1']);
  assert.deepEqual(
    admitOfflineEntry({
      principal: contractor,
      record,
      idempotencyKey: 'key-1',
      appliedKeys: applied,
    }),
    { allowed: false, reason: 'duplicate' },
  );
  assert.deepEqual(
    admitOfflineEntry({
      principal: contractor,
      record,
      idempotencyKey: 'key-2',
      appliedKeys: applied,
    }),
    { allowed: true },
  );
});

test('executive approval requires fresh MFA/step-up (item 114)', () => {
  const pm = principal({ roles: ['PM'] });
  const base = {
    principal: pm,
    action: 'approve',
    now: '2026-12-25T00:10:00.000Z',
    stepUpMaxAgeMinutes: 5,
  };
  assert.equal(
    authorizeExecutiveDecision({ ...base, stepUpVerifiedAt: null }),
    false,
  );
  assert.equal(
    authorizeExecutiveDecision({
      ...base,
      stepUpVerifiedAt: '2026-12-25T00:09:00.000Z',
    }),
    true,
  );
  assert.equal(
    authorizeExecutiveDecision({
      ...base,
      stepUpVerifiedAt: '2026-12-25T00:00:00.000Z',
    }),
    false,
  );
});

test('QC geofence, push sanitization and Outbox dedupe (items 109, 110, 115)', () => {
  const site = { siteLatitude: 32.9, siteLongitude: 13.18, radiusMeters: 200 };
  assert.equal(
    withinQcGeofence({ enabled: false, latitude: 0, longitude: 0, ...site }),
    true,
  );
  assert.equal(
    withinQcGeofence({
      enabled: true,
      latitude: 32.9005,
      longitude: 13.1805,
      ...site,
    }),
    true,
  );
  assert.equal(
    withinQcGeofence({ enabled: true, latitude: 33.5, longitude: 13.18, ...site }),
    false,
  );
  assert.deepEqual(
    sanitizePushPayload({ kind: 'approval', recordId: 'r1', amount: 5000 }),
    { kind: 'approval', recordId: 'r1' },
  );
  assert.equal(
    outboxDedupeKey('mobile.offline.applied', 'task-1', 'key-1'),
    'mobile.offline.applied:task-1:key-1',
  );
});

test('external interface read is narrowed to contractor only (items 105, 113)', () => {
  const interfaces = {
    field: { enabled: true },
    contractor: { enabled: true, startRoute: '/portal' },
    reviewer: { enabled: true },
    executive: { enabled: true },
  };
  assert.deepEqual(narrowInterfacesForExternal(interfaces, true), {
    contractor: { enabled: true, startRoute: '/portal' },
  });
  assert.deepEqual(narrowInterfacesForExternal({}, true), { contractor: {} });
  assert.equal(narrowInterfacesForExternal(interfaces, false), interfaces);
});
