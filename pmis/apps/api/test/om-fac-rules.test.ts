import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  materialVariance, retentionNext, retentionReleasable, varianceNeedsApproval, warrantyRoute,
} from '../src/om/om-fac.rules';

const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/999726_om_fac_spare_reconciliation/migration.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../../../db/sql/999726_om_fac_spare_reconciliation.sql'), 'utf8');

describe('O&M FAC/costs (999726, PR7): rules', () => {
  it('retention lifecycle and self-approval ban are in the door', () => {
    expect(retentionNext('approve', 'requested')).toBe('approved');
    expect(retentionNext('release', 'approved')).toBe('released');
    expect(retentionNext('release', 'requested')).toBeNull();
    expect(sql).toContain('self_approval_forbidden');
    expect(sql).toContain('approved_by <> requested_by');
  });

  it('releasable ceiling respects percent and prior commitments', () => {
    expect(retentionReleasable(100000, 100, 0)).toBe(100000);
    expect(retentionReleasable(100000, 50, 20000)).toBe(30000);
    expect(retentionReleasable(100000, 50, 60000)).toBe(-10000);
  });

  it('material reconciliation is financial: variance qty and value', () => {
    expect(materialVariance({ qtyIssued: 100, qtyReturned: 10, qtyConsumed: 85, unitCost: 250 }))
      .toEqual({ qty: 5, value: 1250 });
    expect(materialVariance({ qtyIssued: 100, qtyReturned: 10, qtyConsumed: 90, unitCost: 250 }))
      .toEqual({ qty: 0, value: 0 });
    expect(varianceNeedsApproval(5, 0)).toBe(true);
    expect(varianceNeedsApproval(0, 0)).toBe(false);
  });

  it('warranty faults route to the contractor, others stay O&M', () => {
    expect(warrantyRoute({ openWarrantyClaim: true, facIssued: false, dlpRunning: true, hasContractor: true }))
      .toBe('warranty_contractor');
    expect(warrantyRoute({ openWarrantyClaim: false, facIssued: false, dlpRunning: true, hasContractor: true }))
      .toBe('warranty_contractor');
    expect(warrantyRoute({ openWarrantyClaim: false, facIssued: true, dlpRunning: false, hasContractor: true }))
      .toBe('om_operations');
    expect(warrantyRoute({ openWarrantyClaim: true, facIssued: false, dlpRunning: true, hasContractor: false }))
      .toBe('om_operations');
  });

  it('migration mirror is byte-identical and keeps every invariant', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('GENERATED ALWAYS AS (qty_issued - qty_returned - qty_consumed)');
    expect(sql).toContain('om_custody_transfers is append-only');
    expect(sql).not.toMatch(/tenant_id|DROP TRIGGER|DROP POLICY/);
  });
});
