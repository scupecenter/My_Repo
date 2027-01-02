import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  materialVariance, retentionDecideRefusal, retentionNext, retentionReleasable, varianceNeedsApproval, warrantyRoute,
} from '../src/om/om-fac.rules';

const sql = readFileSync(
  resolve(__dirname, '../prisma/migrations/202701021251_om_fac_retention_warranty/migration.sql'), 'utf8');
const mirror = readFileSync(
  resolve(__dirname, '../../../db/sql/202701021251_om_fac_retention_warranty.sql'), 'utf8');
const financeControls = readFileSync(
  resolve(__dirname, '../src/finance-hub/finance-controls.service.ts'), 'utf8');

describe('O&M FAC/costs (999737, PR7): rules', () => {
  it('retention lifecycle and self-approval ban are in the door', () => {
    expect(retentionNext('approve', 'requested')).toBe('approved');
    expect(retentionNext('release', 'approved')).toBe('released');
    expect(retentionNext('release', 'requested')).toBeNull();
    expect(sql).toContain('self_approval_forbidden');
    expect(sql).toContain('approved_by <> requested_by');
  });

  it('invoice approval independence: requester, FAC creator/issuer, approver, releaser differ', () => {
    const base = { requestedBy: 'u-req', approvedBy: 'u-app', facIssuedBy: 'u-iss', facCreatedBy: 'u-cre' };
    expect(retentionDecideRefusal({ ...base, action: 'approve', actorId: 'u-req' })).toBe('self_approval_forbidden');
    expect(retentionDecideRefusal({ ...base, action: 'approve', actorId: 'u-iss' })).toBe('self_approval_forbidden');
    expect(retentionDecideRefusal({ ...base, action: 'approve', actorId: 'u-cre' })).toBe('self_approval_forbidden');
    expect(retentionDecideRefusal({ ...base, action: 'approve', actorId: 'u-app' })).toBeNull();
    expect(retentionDecideRefusal({ ...base, action: 'release', actorId: 'u-app' })).toBe('self_approval_forbidden');
    expect(retentionDecideRefusal({ ...base, action: 'release', actorId: 'u-third' })).toBeNull();
    expect(sql).toContain('fac_approver_cannot_release_retention');
    expect(sql).toContain('released_by <> approved_by');
    expect(sql).toContain('retention_released_by <> fac_approved_by');
    // The decide door itself requires the invoices approve permission.
    expect(sql).toContain("app_has_permission(public.app_actor(), 'invoices', 'approve'");
    expect(sql).toContain('The FAC creator cannot issue their own FAC');
  });

  it('omFacSummary scope: every part reads inside the caller scope only', () => {
    expect(financeControls).toContain("regionVisibility(this.access, 'invoices', 'r')");
    expect(financeControls).toContain("regionVisibility(this.access, 'warehouse', 'ws')");
    expect(financeControls).toContain("regionVisibility(this.access, 'warranty_dlp', 'r')");
    expect(financeControls).toContain("this.access.regions('contract_lifecycle', 'view')");
    expect(financeControls).toContain('LEFT JOIN public.sites s ON s.id = c.site_id');
    // The one activation key: om.fac, never the removed finance_hub toggle.
    expect(financeControls).toContain("FROM public.settings WHERE key = 'om.fac'");
    expect(sql).toContain("FROM public.settings WHERE key = 'om.fac'");
    expect(sql).not.toContain("-> 'finance_hub' ->> 'om_fac_retention'");
  });

  it('FAC scope: warranty routing and settings read leak nothing outside scope', () => {
    expect(sql).toContain("app_project_visible(s.project_id, 'warranty_dlp'");
    expect(sql).toContain('om fac settings: admin.settings view only');
    expect(sql).toContain('/admin/settings/screens/om-fac');
    expect(sql).not.toContain('/admin/settings/operations/om-fac');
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
    expect(sql).toContain('INSERT INTO public.custody_transfers');
    expect(sql).not.toContain('CREATE TABLE IF NOT EXISTS public.om_custody_transfers');
    expect(sql).toContain('om_apply_custody_scope');
    expect(sql).toContain("cfg ->> 'require_zero_critical_snags'");
    expect(sql).toContain('SELECT * FROM public.om_faults WHERE id = $1 FOR UPDATE');
    expect(sql).toContain('site_id does not belong to project_id');
    expect(sql).toContain('lifecycle_status');
    expect(sql).not.toContain('lifecycle_state');
    expect(sql).not.toMatch(/tenant_id|DROP TRIGGER|DROP POLICY/);
    // Identity FKs are validated, contractor scope is real, doors idempotent.
    expect(sql).toContain('VALIDATE CONSTRAINT');
    expect(sql).toContain('om_cost_lines_fault_fk');
    expect(sql).toContain("r.register_key = 'contractors' AND r.entity_id = p_contractor");
    expect(sql).toContain('idempotent_replay');
    expect(sql).toContain('om_fac_idempotency_uq');
    expect(sql).toContain('om_retention_idempotency_uq');
    expect(sql).toContain('om_cost_lines_idempotency_uq');
    expect(sql).not.toContain("'owning_unit','Owning unit'");
    expect(sql).toContain("code = 'owning_unit'");
  });
});
