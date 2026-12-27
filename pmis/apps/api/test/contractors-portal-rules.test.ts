import { describe, expect, it } from 'vitest';
import { portalMayCall } from '../src/auth/guest-routes';
import {
  classifyRelated, dateProposalErrors, flushDecision, normalizePortalSettings,
  PORTAL_DEFAULTS, portalFeatureOn, portalRegisterErrors, relatedInScope, relatedKindVisible,
} from '../src/contractors/portal.rules';

describe('contractors/vendors portal rules (12730)', () => {
  it('everything is off until activation, IPC/RFI/submittal included', () => {
    const s = normalizePortalSettings({});
    expect(s).toEqual(PORTAL_DEFAULTS);
    expect(s.enabled).toBe(false);
    expect(portalFeatureOn(s, 'tasks_enabled')).toBe(false);
    expect(portalFeatureOn({ ...s, enabled: true, tasks_enabled: true }, 'tasks_enabled')).toBe(true);
    expect(portalFeatureOn({ ...s, tasks_enabled: true }, 'tasks_enabled')).toBe(false);
  });

  it('settings normalization clamps the signed-link TTL and task cap', () => {
    const s = normalizePortalSettings({ signed_link_ttl_minutes: 99999, max_tasks: 0, enabled: 'yes' });
    expect(s.signed_link_ttl_minutes).toBe(1440);
    expect(s.max_tasks).toBe(1);
    expect(s.enabled).toBe(false);
  });

  it('a date proposal never carries baseline and needs a real date', () => {
    expect(dateProposalErrors({ baseline_date: '2027-01-01', actual_date: '2026-12-24' })
      .map((e) => e.code)).toContain('baseline_read_only');
    expect(dateProposalErrors({}).map((e) => e.code)).toContain('empty_proposal');
    expect(dateProposalErrors({ actual_start: '2026-12-24', actual_date: '2026-12-23' })
      .map((e) => e.code)).toContain('before_start');
    expect(dateProposalErrors({ forecast_start: '2026-12-24', forecast_date: '2026-12-31' })).toEqual([]);
    expect(dateProposalErrors({ actual_date: '24-12-2026' }).map((e) => e.code)).toContain('invalid_date');
  });

  it('related records classify PO/WO, delivery, invoice, contract; IPC/RFI/submittal stay hidden while off', () => {
    expect(classifyRelated('register', 'procurement')).toBe('po_wo');
    expect(classifyRelated('register', 'warehouse')).toBe('delivery');
    expect(classifyRelated('register', 'invoices')).toBe('invoice');
    expect(classifyRelated('register', 'contract_boq')).toBe('contract');
    expect(classifyRelated('register', 'contractors', 'contract')).toBe('contract');
    expect(classifyRelated('register', 'quality', 'rfi')).toBe('rfi');
    expect(classifyRelated('register', 'quality', 'submittal')).toBe('submittal');
    expect(classifyRelated('register', 'invoices', 'ipc')).toBe('ipc');
    // Item 256: IPC is an Invoices record (invoice_kind IPC); RFI/submittal
    // are registers of the existing register engine.
    expect(classifyRelated('register', 'invoices', null, 'IPC')).toBe('ipc');
    expect(classifyRelated('register', 'rfi')).toBe('rfi');
    expect(classifyRelated('register', 'submittal')).toBe('submittal');
    const on = { ...PORTAL_DEFAULTS, enabled: true, related_enabled: true };
    expect(relatedKindVisible('po_wo', on)).toBe(true);
    expect(relatedKindVisible('ipc', on)).toBe(false);
    expect(relatedKindVisible('rfi', on)).toBe(false);
    expect(relatedKindVisible('submittal', on)).toBe(false);
    const allOn = { ...on, ipc_enabled: true, rfi_enabled: true, submittal_enabled: true };
    expect(relatedKindVisible('ipc', allOn)).toBe(true);
    expect(relatedKindVisible('rfi', allOn)).toBe(true);
    expect(relatedKindVisible('submittal', allOn)).toBe(true);
  });

  it('a portal RFI/submittal submission needs its title and question/description (item 256)', () => {
    expect(portalRegisterErrors('rfi', { title: 'Beam size', question: 'Which size?' })).toEqual([]);
    expect(portalRegisterErrors('rfi', { title: 'Beam size' }).map((e) => e.path)).toContain('/question');
    expect(portalRegisterErrors('submittal', { title: 'Cable', description: 'Datasheet' })).toEqual([]);
    expect(portalRegisterErrors('submittal', { description: 'Datasheet' }).map((e) => e.path)).toContain('/title');
    expect(portalRegisterErrors('rfi', { title: 'T', question: 'Q', procurement_record_id: 'nope' })
      .map((e) => e.path)).toContain('/procurement_record_id');
    expect(portalRegisterErrors('submittal', { title: 'T', description: 'D', due_date: '2027-13-01' })
      .map((e) => e.code)).toContain('invalid_date');
  });

  it('the offline queue is not flushed after suspension or a PO/WO end', () => {
    const base = {
      settings: { ...PORTAL_DEFAULTS, enabled: true, offline_enabled: true },
      memberStatus: 'active' as const, companySuspended: false, today: '2026-12-24',
    };
    expect(flushDecision(base)).toEqual({ allowed: true });
    expect(flushDecision({ ...base, companySuspended: true })).toEqual({ allowed: false, reason: 'company_suspended' });
    expect(flushDecision({ ...base, memberStatus: 'suspended' })).toEqual({ allowed: false, reason: 'member_suspended' });
    expect(flushDecision({ ...base, poWoEndedOn: '2026-12-23' })).toEqual({ allowed: false, reason: 'po_wo_ended' });
    expect(flushDecision({ ...base, poWoEndedOn: '2026-12-24' })).toEqual({ allowed: true });
    expect(flushDecision({ ...base, settings: PORTAL_DEFAULTS })).toEqual({ allowed: false, reason: 'portal_off' });
    // Company membership alone never flushes: no live started assignment, no flush.
    expect(flushDecision({ ...base, hasActiveAssignment: false })).toEqual({ allowed: false, reason: 'no_active_assignment' });
    expect(flushDecision({ ...base, hasActiveAssignment: true })).toEqual({ allowed: true });
  });

  it('related records show only the assigned, actually-started scope (same company is not enough)', () => {
    const task = 'task-started';
    const order = 'order-live';
    const scope = { task_ids: [task], order_ids: [order] };
    // The assigned started task and its PO/WO, and rows linked to them, show.
    expect(relatedInScope({ group: 'task', kind: 'task', id: task }, scope)).toBe(true);
    expect(relatedInScope({ group: 'register', kind: 'po_wo', id: order }, scope)).toBe(true);
    expect(relatedInScope({ group: 'register', kind: 'invoice', id: 'inv-1', order_ref: order }, scope)).toBe(true);
    expect(relatedInScope({ group: 'snag', kind: 'snag', id: 'snag-1', task_id: task }, scope)).toBe(true);
    // Another task/order of the SAME company, unassigned or not yet started, stays hidden.
    expect(relatedInScope({ group: 'task', kind: 'task', id: 'task-unassigned' }, scope)).toBe(false);
    expect(relatedInScope({ group: 'register', kind: 'po_wo', id: 'order-unassigned' }, scope)).toBe(false);
    expect(relatedInScope({ group: 'register', kind: 'invoice', id: 'inv-2', order_ref: 'order-unassigned' }, scope)).toBe(false);
    expect(relatedInScope({ group: 'register', kind: 'contract', id: 'contract-1' }, scope)).toBe(false);
    // A same-company user with no live started assignment has an empty scope: nothing shows.
    const empty = { task_ids: [], order_ids: [] };
    expect(relatedInScope({ group: 'task', kind: 'task', id: task }, empty)).toBe(false);
    expect(relatedInScope({ group: 'register', kind: 'po_wo', id: order }, empty)).toBe(false);
    expect(relatedInScope({ group: 'register', kind: 'invoice', id: 'inv-1', order_ref: order }, empty)).toBe(false);
  });

  it('a portal account is confined to the workspace routes', () => {
    expect(portalMayCall('GET', '/portal/tasks')).toBe(true);
    expect(portalMayCall('POST', '/portal/tasks/x/date-proposals')).toBe(true);
    expect(portalMayCall('POST', '/portal/offline/flush-check')).toBe(true);
    expect(portalMayCall('GET', '/portal/admin/date-proposals')).toBe(false);
    expect(portalMayCall('POST', '/portal/admin/members')).toBe(false);
    expect(portalMayCall('GET', '/sites')).toBe(false);
    expect(portalMayCall('GET', '/registers/procurement')).toBe(false);
    expect(portalMayCall('POST', '/messages')).toBe(false);
    expect(portalMayCall('GET', '/me')).toBe(true);
    expect(portalMayCall('POST', '/auth/logout')).toBe(true);
    expect(portalMayCall('PUT', '/settings/contractors-portal')).toBe(false);
  });
});
