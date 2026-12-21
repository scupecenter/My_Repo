/**
 * Behavioral PMO type (P0 point 7), pure mirror of the migration 9629 doors
 * (pmo_can_approve / pmo_compliance_check): routing by type for all four types,
 * the financial delegation band, and mandatory vs advisory compliance.
 */
import { describe, expect, it } from 'vitest';
import { pmoCanApprove, pmoCompliance, PMO_TYPES } from '../src/settings/pmo-type';

const limits = {
  enabled: true,
  financial_delegation: {
    enabled: true,
    currency: 'LYD',
    bands: { project_manager: 100, programme_manager: 500, pmo: 5000, portfolio_board: 50000 },
    require_second_approver_above: 10000,
  },
};

describe('pmoCanApprove routing (four types)', () => {
  it('supportive: the project approves', () => {
    expect(pmoCanApprove('supportive', 'project_manager').can_approve).toBe(true);
    expect(pmoCanApprove('supportive', 'programme_manager').can_approve).toBe(true);
    expect(pmoCanApprove('supportive', 'project_manager').compliance_mandatory).toBe(false);
  });
  it('controlling and directive: the PMO approves, the project does not', () => {
    for (const t of ['controlling', 'directive'] as const) {
      expect(pmoCanApprove(t, 'pmo').can_approve).toBe(true);
      const no = pmoCanApprove(t, 'programme_manager');
      expect(no.can_approve).toBe(false);
      expect(no.required_role).toBe('pmo');
      expect(no.reason_code).toBe('routing');
      expect(no.compliance_mandatory).toBe(true);
    }
    expect(pmoCanApprove('directive', 'pmo').direct_management).toBe(true);
    expect(pmoCanApprove('controlling', 'pmo').direct_management).toBe(false);
  });
  it('strategic: only the portfolio board (or admin fallback)', () => {
    expect(pmoCanApprove('strategic', 'pmo').can_approve).toBe(false);
    expect(pmoCanApprove('strategic', 'portfolio_board').can_approve).toBe(true);
    const admin = pmoCanApprove('strategic', 'system_admin');
    expect(admin.can_approve).toBe(true);
    expect(admin.fallback_used).toBe(true);
  });
  it('unknown role never approves, in every type', () => {
    for (const t of PMO_TYPES) expect(pmoCanApprove(t, 'viewer').reason_code).toBe('unknown_role');
  });
});

describe('financial delegation matrix', () => {
  it('within band approves, above band names the required role', () => {
    expect(pmoCanApprove('controlling', 'pmo', 4000, 'LYD', limits).can_approve).toBe(true);
    const over = pmoCanApprove('controlling', 'pmo', 20000, 'LYD', limits);
    expect(over.can_approve).toBe(false);
    expect(over.required_role).toBe('portfolio_board');
    expect(over.second_approver_required).toBe(true);
  });
  it('off by default: no band enforcement while switches are off', () => {
    const off = { ...limits, enabled: false };
    expect(pmoCanApprove('controlling', 'pmo', 999999, 'LYD', off).can_approve).toBe(true);
  });
  it('currency mismatch is refused, never converted', () => {
    expect(pmoCanApprove('controlling', 'pmo', 10, 'USD', limits).reason_code).toBe('currency_mismatch');
  });
});

describe('mandatory compliance', () => {
  const checks = [{ code: 'budget_review', passed: true }, { code: 'risk_review', passed: false }];
  it('supportive is advisory: failed checks do not block', () => {
    const r = pmoCompliance('supportive', checks);
    expect(r.ok).toBe(true);
    expect(r.advisory_failed).toEqual(['risk_review']);
  });
  it('controlling/directive/strategic block on a failed check', () => {
    for (const t of ['controlling', 'directive', 'strategic'] as const) {
      const r = pmoCompliance(t, checks);
      expect(r.mandatory).toBe(true);
      expect(r.ok).toBe(false);
      expect(r.failed).toEqual(['risk_review']);
    }
  });
  it('configured required checks must be present and passed when enabled', () => {
    const r = pmoCompliance('controlling', [{ code: 'budget_review', passed: true }], ['budget_review', 'gate_evidence'], true);
    expect(r.ok).toBe(false);
    expect(r.failed).toEqual(['gate_evidence']);
    const off = pmoCompliance('controlling', [], ['gate_evidence'], false);
    expect(off.ok).toBe(true);
  });
});
