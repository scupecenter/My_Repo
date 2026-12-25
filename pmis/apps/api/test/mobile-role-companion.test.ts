import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  admitOfflineEntry,
  authorizeExecutiveDecision,
  authorizeMobileRecord,
  interfaceForPrincipal,
  narrowInterfacesForPrincipal,
  outboxDedupeKey,
  sanitizePushPayload,
  withinQcGeofence,
  type MobilePrincipal,
} from '../src/connect-mobile/mobile-role-companion.rules';
import {
  buildMobileOutboxEmission,
  emitMobileOutbox,
  mobileSyncOutboxEvent,
  mobileSyncRecordId,
  type MobileOutboxEmission,
} from '../src/connect-mobile/mobile-outbox';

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

test('negative: an employee is never widened by higher-role data (items 105, 114)', () => {
  // A narrower held role wins over every wider one on the same account:
  // the server decides the interface, the phone cannot claim a higher one.
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['SITE_ENG', 'PM', 'STEERING_CHAIR'] })),
    'field_internal',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['FIELD_TEAM_LEADER', 'PMO_MANAGER'] })),
    'field_internal',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['CW_TL', 'PM'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['CONTRACTOR_TEAM_LEADER', 'STEERING'] })),
    'contractor_external',
  );
  // Unknown role codes the server does not recognise resolve to no
  // interface at all, and every door behind them stays shut. (Role
  // codes here are the ones the server read from assignments, never a
  // client claim, so case alone neither widens nor narrows anyone.)
  const record = { id: 'task-1', companyId: null, workOrderClosed: false };
  for (const roles of [['ADMIN'], ['WFR_UNKNOWN'], ['PMO_MANAGER '], []]) {
    const forged = principal({ roles });
    assert.equal(interfaceForPrincipal(forged), null, roles.join(','));
    assert.deepEqual(authorizeMobileRecord(forged, record, 'read'), {
      allowed: false,
      reason: 'no_mobile_interface',
    });
  }
  // Fresh step-up never substitutes for the executive role itself:
  // field and reviewer principals cannot decide executive actions.
  for (const roles of [['SITE_ENG'], ['CW_TL'], ['CONTRACTOR_TEAM_LEADER']]) {
    for (const action of ['approve', 'reject', 'override']) {
      assert.equal(
        authorizeExecutiveDecision({
          principal: principal({ roles }),
          action,
          stepUpVerifiedAt: '2026-12-25T00:09:00.000Z',
          now: '2026-12-25T00:10:00.000Z',
          stepUpMaxAgeMinutes: 5,
        }),
        false,
        `${roles[0]} ${action}`,
      );
    }
  }
  // A suspended company locks even an executive principal out.
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['PM'], companySuspended: true })),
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
  // A personal record (the caller's own notification/device row, scoped
  // to the actor by the database door) carries no company: the sync
  // door admits it for a resolved contractor interface, while company
  // records above stay isolated. A principal with no interface is
  // refused even the personal record.
  const personal = { id: 'notification-1', companyId: null, workOrderClosed: false };
  assert.deepEqual(authorizeMobileRecord(a, personal, 'write'), { allowed: true });
  assert.deepEqual(
    admitOfflineEntry({
      principal: principal({ roles: ['WFR_UNKNOWN'] }),
      record: personal,
      idempotencyKey: 'key-no-interface',
      appliedKeys: new Set<string>(),
    }),
    { allowed: false, reason: 'no_mobile_interface' },
  );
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
  // Item 109: content smuggled in the kind or the identifier collapses
  // to the neutral code / empty identifier, never leaves the server.
  assert.deepEqual(
    sanitizePushPayload({
      kind: 'Invoice 5000 for Acme',
      recordId: 'r1 title=secret',
      title: 'secret',
    }),
    { kind: 'sync', recordId: '' },
  );
  assert.equal(
    outboxDedupeKey('mobile.offline.applied', 'task-1', 'key-1'),
    'mobile.offline.applied:task-1:key-1',
  );
});

test('server decides the employee interface and refuses higher-role data (items 105, 113)', () => {
  const interfaces = {
    field: { enabled: true, startRoute: '/field' },
    contractor: { enabled: true, startRoute: '/portal' },
    reviewer: { enabled: true, startRoute: '/approvals' },
    executive: { enabled: true, startRoute: '/dashboard' },
  };
  // A field employee who also holds an executive role is decided by
  // the server to the narrower field interface, and the answer carries
  // the field configuration only: reviewer/executive data is refused,
  // not merely hidden by the shell.
  const fieldEmployee = principal({ roles: ['SITE_ENG', 'PM'] });
  assert.equal(interfaceForPrincipal(fieldEmployee), 'field_internal');
  assert.deepEqual(
    narrowInterfacesForPrincipal(
      interfaces,
      interfaceForPrincipal(fieldEmployee),
    ),
    { field: { enabled: true, startRoute: '/field' } },
  );
  // A guest learns the contractor configuration and no staff one.
  assert.deepEqual(
    narrowInterfacesForPrincipal(
      interfaces,
      interfaceForPrincipal(principal({ roles: ['GUEST', 'PM'] })),
    ),
    { contractor: { enabled: true, startRoute: '/portal' } },
  );
  // No mobile role, or a revoked principal: no interface data at all.
  assert.deepEqual(
    narrowInterfacesForPrincipal(
      interfaces,
      interfaceForPrincipal(principal({ roles: ['WFR_UNKNOWN'] })),
    ),
    {},
  );
  assert.deepEqual(
    narrowInterfacesForPrincipal(
      interfaces,
      interfaceForPrincipal(principal({ roles: ['PM'], revoked: true })),
    ),
    {},
  );
  // Role families outside the exact list resolve on the server too,
  // and a System Admin reaches executive only with no narrower role.
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['FIELD_TECHNICIAN'] })),
    'field_internal',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: ['QC_REVIEWER'] })),
    'leaders_reviewers',
  );
  assert.equal(
    interfaceForPrincipal(principal({ roles: [], isSystemAdmin: true })),
    'executive',
  );
  assert.equal(
    interfaceForPrincipal(
      principal({ roles: ['SITE_ENG'], isSystemAdmin: true }),
    ),
    'field_internal',
  );
  assert.deepEqual(narrowInterfacesForPrincipal({}, 'executive'), {
    executive: {},
  });
});


test('Outbox emission: codes, dedupe key and IDs-only subject (item 115)', () => {
  const e = buildMobileOutboxEmission(
    'mobile.offline.applied',
    'task-1',
    'key-1',
    {
      user_id: 'user-1',
      action_id: 'key-1',
      record_id: 'task-1',
      title: 'SECRET TITLE',
      amount: 5000,
      push_token: 'secret-token',
    },
  );
  assert.equal(e.source, 'connect_mobile');
  // The intake accepts underscore codes; the dotted contract name and
  // the existing dedupe key travel unchanged.
  assert.equal(e.event, 'mobile_offline_applied');
  assert.equal(e.eventName, 'mobile.offline.applied');
  assert.equal(e.dedupeKey, 'mobile.offline.applied:task-1:key-1');
  assert.deepEqual(e.subject, {
    event_name: 'mobile.offline.applied',
    record_id: 'task-1',
    subject_id: 'task-1',
    user_id: 'user-1',
    action_id: 'key-1',
  });
  assert.equal(JSON.stringify(e.subject).includes('SECRET'), false);
  // A long record/action pair still yields one bounded, stable key.
  const long1 = buildMobileOutboxEmission(
    'mobile.offline.conflict',
    'r'.repeat(128),
    'k'.repeat(128),
  );
  const long2 = buildMobileOutboxEmission(
    'mobile.offline.conflict',
    'r'.repeat(128),
    'k'.repeat(128),
  );
  assert.ok(long1.dedupeKey.length <= 200);
  assert.equal(long1.dedupeKey, long2.dedupeKey);
});

test('sync answers map to applied, conflict and approval.decided (item 115)', () => {
  assert.equal(
    mobileSyncOutboxEvent('notification_read', 'done'),
    'mobile.offline.applied',
  );
  assert.equal(
    mobileSyncOutboxEvent('approval_decide', 'done'),
    'mobile.approval.decided',
  );
  // An online-only approval was not decided on the phone: conflict.
  assert.equal(
    mobileSyncOutboxEvent('approval_decide', 'attention'),
    'mobile.offline.conflict',
  );
  assert.equal(mobileSyncOutboxEvent('teleport', 'attention'), 'mobile.offline.conflict');
  assert.equal(mobileSyncOutboxEvent('notification_read', 'pending'), null);
  assert.equal(
    mobileSyncRecordId({
      id: 'act-1',
      payload: { notification_id: 'n-1', title: 'x' },
    }),
    'n-1',
  );
  assert.equal(mobileSyncRecordId({ id: 'act-2', payload: {} }), 'act-2');
});

test('emission dedupes by key and never fails the door (item 115)', async () => {
  // A runner standing in for automation_event_outbox: its UNIQUE
  // dedupe_key inserts the first emission and answers duplicate after.
  const rows = new Map<string, MobileOutboxEmission>();
  const run = async (e: MobileOutboxEmission) => {
    if (rows.has(e.dedupeKey)) return { status: 'duplicate' };
    rows.set(e.dedupeKey, e);
    return { status: 'queued' };
  };
  const first = await emitMobileOutbox(
    run,
    'mobile.interface.routed',
    'user-1',
    'session-1',
    { user_id: 'user-1', session_id: 'session-1' },
  );
  const repeat = await emitMobileOutbox(
    run,
    'mobile.interface.routed',
    'user-1',
    'session-1',
    { user_id: 'user-1', session_id: 'session-1' },
  );
  assert.deepEqual(first, { status: 'queued' });
  assert.deepEqual(repeat, { status: 'duplicate' });
  assert.equal(rows.size, 1);
  // Intake absent/refusing: the door still answers, nothing throws.
  const refused = await emitMobileOutbox(
    async () => {
      throw new Error('intake off');
    },
    'mobile.session.locked',
    'user-1',
    'session-1',
  );
  assert.equal(refused, null);
});
