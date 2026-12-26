import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { omDispatchScopeComplete, omNextStatus } from '../src/om/om-operations.rules';
import { omMetrics } from '../src/om/om-metrics.rules';
import { materialVariance, retentionNext, warrantyRoute } from '../src/om/om-fac.rules';
import { canSwitch, checklistGo, readinessNext, shareDaysValid } from '../src/om/om-workspace.rules';

const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/999744_om_workspace_readiness/migration.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../../../db/sql/999744_om_workspace_readiness.sql'), 'utf8');

/**
 * O&M acceptance (PR8): the whole chain PR5 -> PR8 in one scenario.
 * Report EM fault -> dispatch with custody scope -> restore -> metrics ->
 * warranty routing -> FAC/retention -> material reconciliation ->
 * readiness GO -> hypercare -> exit, with the switcher and sharing scope.
 */
describe('O&M acceptance E2E (999741-999744)', () => {
  it('fault lifecycle, metrics, FAC and readiness chain', () => {
    let status = omNextStatus('assign', 'reported');
    expect(status).toBe('assigned');
    expect(omDispatchScopeComplete('contractor-1', 'custody-1')).toBe(true);
    status = omNextStatus('dispatch', status!);
    status = omNextStatus('start', status!);
    status = omNextStatus('restore', status!);
    expect(omNextStatus('close', status!)).toBe('closed');

    const m = omMetrics({
      periodHours: 720, downtimeHours: 3.6, failures: 2,
      restoredTotal: 2, restoredOnTime: 2, restoreHoursTotal: 3.6,
    });
    expect(m.uptimePct).toBe(99.5);
    expect(m.slaCompliancePct).toBe(100);

    expect(warrantyRoute({
      openWarrantyClaim: false, facIssued: true, dlpRunning: false, hasContractor: true,
    })).toBe('om_operations');
    expect(retentionNext('approve', 'requested')).toBe('approved');
    expect(retentionNext('release', 'approved')).toBe('released');
    expect(materialVariance({ qtyIssued: 50, qtyReturned: 5, qtyConsumed: 45, unitCost: 100 }))
      .toEqual({ qty: 0, value: 0 });

    const checklist = [
      { key: 'spares', label: 'Spares in warehouse', passed: true },
      { key: 'noc', label: 'NOC monitoring live', passed: true },
      { key: 'oncall', label: 'On-call rota published', passed: true },
    ];
    expect(checklistGo(checklist)).toBe(true);
    expect(checklistGo([...checklist, { key: 'permits', label: 'Permits', passed: false }])).toBe(false);
    expect(readinessNext('go', 'draft')).toBe('go');
    expect(readinessNext('start_hypercare', 'go')).toBe('in_hypercare');
    expect(readinessNext('exit_hypercare', 'in_hypercare')).toBe('exited');
    expect(readinessNext('exit_hypercare', 'go')).toBeNull();
  });

  it('switcher and sharing never widen scope', () => {
    expect(canSwitch(['p1', 'p2'], 'p2')).toBe(true);
    expect(canSwitch(['p1'], 'p2')).toBe(false);
    expect(shareDaysValid(30, 90)).toBe(true);
    expect(shareDaysValid(91, 90)).toBe(false);
    expect(shareDaysValid(0, 90)).toBe(false);
  });

  it('migration mirror is byte-identical and keeps every invariant', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('project_members.is_default');
    expect(sql).toContain("entity_type = 'site'");
    expect(sql).not.toContain('q.token');
    expect(sql).not.toMatch(/tenant_id|DROP TRIGGER|DROP POLICY/);
  });
});
