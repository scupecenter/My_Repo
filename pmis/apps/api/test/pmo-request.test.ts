import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizePmoRequestSettings, planRequestKinds, PMO_REQUEST_DEFAULTS, transitionRefusal } from '../src/pmo-request/pmo-request.service';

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
  it('migration keeps one request entity, append-only events, RLS forced', () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12526_pmo_requests', 'migration.sql'), 'utf8');
    for (const needle of ['pmo_requests', 'pmo_request_events', 'received_pmo', 'closed_pmo', 'source_key', 'FORCE ROW LEVEL SECURITY']) {
      expect(sql, needle).toContain(needle);
    }
  });
});
