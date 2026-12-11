import { describe, expect, it } from 'vitest';
import { auditRowsToCsv, auditRowsToJson, pmoAuditRows } from './auditExport';
import type { AuditRow } from '@/api/logs';

const row = (over: Partial<AuditRow> = {}): AuditRow => ({
  id: 'a1', at: '2026-12-12T00:00:00Z',
  actor: { id: 'u1', display_name: 'Demo', employee_id: 'E1' },
  action: 'pmo_setting_update', entity_type: 'setting', entity_id: 'pmo.evm_thresholds',
  before: { x: 1 }, after: { x: 2 }, reason: 'r', ...over,
});

describe('pmoAuditRows', () => {
  it('keeps only the setting rows whose key starts with pmo.', () => {
    const rows = [row(), row({ entity_id: 'security.locks' }), row({ entity_type: 'register', entity_id: 'pmo.x' })];
    expect(pmoAuditRows(rows)).toHaveLength(1);
    expect(pmoAuditRows(rows)[0].entity_id).toBe('pmo.evm_thresholds');
  });
  it('the JSON export carries id, actor, action, key, before and after', () => {
    const parsed = JSON.parse(auditRowsToJson([row()])) as Record<string, unknown>[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0].entity_id).toBe('pmo.evm_thresholds');
    expect((parsed[0].actor as Record<string, unknown>).display_name).toBe('Demo');
    expect(parsed[0].before).toEqual({ x: 1 });
  });
  it('the CSV export has one header and one row per change, with JSON before/after', () => {
    const lines = auditRowsToCsv([row()]).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('at,actor,action,entity_id,before,after,reason');
    expect(lines[1]).toContain('pmo.evm_thresholds');
    expect(lines[1]).toContain('Demo');
  });
  it('the CSV export quotes a reason that holds a comma', () => {
    const lines = auditRowsToCsv([row({ reason: 'a, b' })]).split('\n');
    expect(lines[1]).toContain('"a, b"');
  });
});
