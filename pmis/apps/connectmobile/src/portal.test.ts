import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  holdPortalQueue, portalCanQueue, portalFlushDecision, portalRoute,
  type PortalIdentity, type PortalSwitches,
} from './portal.js';
import type { ConnectMobileAction } from './sync.js';

const switches: PortalSwitches = {
  enabled: true, tasks_enabled: true, date_proposals_enabled: true, documents_enabled: true,
  related_enabled: true, offline_enabled: true, signed_links_enabled: true,
  ipc_enabled: false, rfi_enabled: false, submittal_enabled: false,
};
const identity: PortalIdentity = {
  party_id: 'p1', party_name: 'Acme', role: 'member',
  member_status: 'active', company_suspended: false, portal_enabled: true,
};

test('portal queue kinds queue only while the portal and offline are on', () => {
  assert.equal(portalCanQueue('portal_date_proposal', switches), true);
  assert.equal(portalCanQueue('portal_document_upload', switches), true);
  assert.equal(portalCanQueue('approval_decide', switches), false);
  assert.equal(portalCanQueue('portal_date_proposal', { ...switches, enabled: false }), false);
  assert.equal(portalCanQueue('portal_date_proposal', { ...switches, offline_enabled: false }), false);
});

test('the queue is not flushed after suspension or a PO/WO end', () => {
  const base = { switches, identity, today: '2026-12-24' };
  assert.deepEqual(portalFlushDecision(base), { allowed: true });
  assert.deepEqual(portalFlushDecision({ ...base, identity: { ...identity, company_suspended: true } }),
    { allowed: false, reason: 'company_suspended' });
  assert.deepEqual(portalFlushDecision({ ...base, identity: { ...identity, member_status: 'suspended' } }),
    { allowed: false, reason: 'member_suspended' });
  assert.deepEqual(portalFlushDecision({ ...base, poWoEndedOn: '2026-12-23' }),
    { allowed: false, reason: 'po_wo_ended' });
  assert.deepEqual(portalFlushDecision({ ...base, poWoEndedOn: '2026-12-24' }), { allowed: true });
  assert.deepEqual(portalFlushDecision({ ...base, identity: null }), { allowed: false, reason: 'not_a_member' });
  assert.deepEqual(portalFlushDecision({ ...base, switches: { ...switches, enabled: false } }),
    { allowed: false, reason: 'portal_off' });
  // Company membership alone never flushes: no live started assignment, no flush.
  assert.deepEqual(portalFlushDecision({ ...base, hasActiveAssignment: false }),
    { allowed: false, reason: 'no_active_assignment' });
  assert.deepEqual(portalFlushDecision({ ...base, hasActiveAssignment: true }), { allowed: true });
});

test('held actions stay queued as attention with the reason, others untouched', () => {
  const actions: ConnectMobileAction[] = [
    { id: '1', kind: 'portal_date_proposal', groupId: 'g', label: 'dates', createdAt: '2026-12-24T00:00:00Z', state: 'waiting', tries: 0 },
    { id: '2', kind: 'snag_photo', groupId: 'g', label: 'photo', createdAt: '2026-12-24T00:00:00Z', state: 'waiting', tries: 0 },
  ];
  const held = holdPortalQueue(actions, 'company_suspended');
  assert.equal(held[0]?.state, 'attention');
  assert.equal(held[0]?.reason, 'company_suspended');
  assert.equal(held[1]?.state, 'waiting');
});

test('a bound account routes to the one workspace, staff do not', () => {
  assert.equal(portalRoute(identity), '/portal');
  assert.equal(portalRoute(null), null);
});
