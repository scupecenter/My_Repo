import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  OM_AI_CAN_EXECUTE, OM_PLATFORM_SERVICES, OM_SLA_DEFAULTS, omDispatchScopeComplete,
  omNextStatus, omSlaBreached, omSlaValid,
} from '../src/om/om-operations.rules';

const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/999741_om_operations_dispatch/migration.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../../../db/sql/999741_om_operations_dispatch.sql'), 'utf8');

describe('O&M operations (999741, PR5): rules', () => {
  it('state machine allows only the agreed transitions', () => {
    expect(omNextStatus('assign', 'reported')).toBe('assigned');
    expect(omNextStatus('dispatch', 'assigned')).toBe('dispatched');
    expect(omNextStatus('start', 'dispatched')).toBe('in_progress');
    expect(omNextStatus('restore', 'in_progress')).toBe('restored');
    expect(omNextStatus('close', 'restored')).toBe('closed');
    expect(omNextStatus('close', 'in_progress')).toBeNull();
    expect(omNextStatus('dispatch', 'closed')).toBeNull();
    expect(omNextStatus('cancel', 'dispatched')).toBeNull();
  });

  it('SLA defaults are valid and inverted hours are refused', () => {
    expect(omSlaValid(OM_SLA_DEFAULTS)).toBe(true);
    expect(omSlaValid({ ...OM_SLA_DEFAULTS, EM: { response: 9, restore: 8 } })).toBe(false);
    expect(omSlaValid({ ...OM_SLA_DEFAULTS, PM: { response: 0, restore: 72 } })).toBe(false);
  });

  it('breach is derived; a cancelled fault never breaches', () => {
    expect(omSlaBreached('2026-01-01T08:00:00Z', null, '2026-01-01T09:00:00Z', 'in_progress')).toBe(true);
    expect(omSlaBreached('2026-01-01T08:00:00Z', '2026-01-01T07:00:00Z', '2026-01-02T00:00:00Z', 'restored')).toBe(false);
    expect(omSlaBreached('2026-01-01T08:00:00Z', null, '2026-01-02T00:00:00Z', 'cancelled')).toBe(false);
  });

  it('dispatch needs contractor and custody holder; AI never executes', () => {
    expect(omDispatchScopeComplete('c', 'h')).toBe(true);
    expect(omDispatchScopeComplete('c', null)).toBe(false);
    expect(omDispatchScopeComplete(null, 'h')).toBe(false);
    expect(OM_AI_CAN_EXECUTE).toBe(false);
    expect(OM_PLATFORM_SERVICES).toContain('report_center');
    expect(OM_PLATFORM_SERVICES).toHaveLength(14);
  });

  it('migration mirror is byte-identical and keeps every invariant', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('project_id           uuid NOT NULL');
    expect(sql).toContain('ai_can_execute       boolean NOT NULL DEFAULT false CHECK (ai_can_execute = false)');
    expect(sql).not.toMatch(/tenant_id|DROP TRIGGER|DROP POLICY/);
    for (const s of OM_PLATFORM_SERVICES) expect(sql).toContain(`'${s}'`);
  });
});
