import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { escalationDue, normalizePmoRequestSettings, pendingRefusal, planNeedsToRequests, planReleased, planRequestKinds, PMO_REQUEST_DEFAULTS, transitionRefusal } from '../src/pmo-request/pmo-request.service';

describe('unified PMO request', () => {
  it('a civil/TE plan raises vehicle only when needed, plus advance and assignment', () => {
    expect(planRequestKinds({ needsVehicle: true, needsAdvance: true, needsAssignment: true }))
      .toEqual(['vehicle', 'advance', 'assignment']);
    expect(planRequestKinds({ needsVehicle: false, needsAdvance: true, needsAssignment: true }))
      .toEqual(['advance', 'assignment']);
  });
  it('one cycle: PMO receives, executor required, sealed issue required, PMO closes locked', () => {
    expect(transitionRefusal('received_pmo', 'in_preparation', {})).toBe('executor_required');
    expect(transitionRefusal('received_pmo', 'in_preparation', { executorId: 'u1' })).toBeNull();
    expect(transitionRefusal('ready_to_issue', 'issued', {})).toBe('sealed_issue_required');
    expect(transitionRefusal('ready_to_issue', 'issued', { sealedRef: 'doc-1' })).toBeNull();
    expect(transitionRefusal('received_pmo', 'closed_pmo', {})).toBe('invalid_transition');
    expect(transitionRefusal('returned_settled', 'closed_pmo', {})).toBeNull();
  });
  it('executor positions default to the PMO hubs and normalize from settings only', () => {
    expect(PMO_REQUEST_DEFAULTS.positions).toEqual({ vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PMO_MANAGER' });
    expect(normalizePmoRequestSettings({ enabled: true }).enabled).toBe(true);
    expect(normalizePmoRequestSettings('junk')).toEqual(PMO_REQUEST_DEFAULTS);
  });
  it('plan approval auto-generates per need with work type and reason from the item, Civil/TE reasons incl. inspection', () => {
    const reqs = planNeedsToRequests({ planRef: 'plan-1', discipline: 'civil', needs: [
      { kind: 'vehicle', workType: 'inspection', reason: 'site inspection visit' },
      { kind: 'advance', workType: 'materials', reason: 'cement purchase', amount: 500 },
      { kind: 'assignment', workType: 'tower-erection', reason: 'crew assignment' },
    ] });
    expect(reqs.map((r) => r.kind)).toEqual(['vehicle', 'advance', 'assignment']);
    expect(reqs[0].work_type).toBe('inspection');
    expect(new Set(reqs.map((r) => r.source_key)).size).toBe(3);
    const te = planNeedsToRequests({ planRef: 'plan-2', discipline: 'te', needs: [
      { kind: 'assignment', workType: 'inspection', reason: 'antenna inspection' }] });
    expect(te[0].discipline).toBe('te');
  });
  it('no pending without owner/deadline, escalation due before deadline, complete needs release the plan', () => {
    expect(pendingRefusal({})).toBe('owner_required');
    expect(pendingRefusal({ ownerPosition: 'FIN_ADVISOR' })).toBe('deadline_required');
    expect(pendingRefusal({ ownerPosition: 'FIN_ADVISOR', deadlineAt: '2026-12-20T00:00:00Z' })).toBeNull();
    expect(escalationDue(new Date('2026-12-20T00:00:00Z'), new Date('2026-12-19T21:00:00Z'), 4)).toBe(true);
    expect(planReleased(['closed_pmo', 'returned_settled', 'closed_pmo'])).toBe(true);
    expect(planReleased(['closed_pmo', 'issued'])).toBe(false);
  });
  it('migration keeps one request entity, append-only events, RLS forced', () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12526_pmo_requests', 'migration.sql'), 'utf8');
    for (const needle of ['pmo_requests', 'pmo_request_events', 'received_pmo', 'closed_pmo', 'source_key', 'FORCE ROW LEVEL SECURITY']) {
      expect(sql, needle).toContain(needle);
    }
  });
});
