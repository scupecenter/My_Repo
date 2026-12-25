import { describe, expect, it } from 'vitest';
import {
  facMissing,
  omFacRetentionSettings,
  retentionAmount,
  warrantyFaultRoute,
} from '../src/finance-hub/om-fac-retention.rules';

describe('O&M FAC retention settings (999737)', () => {
  it('defaults OFF with zero-critical and contractor routing guards on', () => {
    expect(omFacRetentionSettings(null)).toEqual({
      enabled: false,
      requireZeroCriticalSnags: true,
      autoRouteDlpFaultToContractor: true,
      defaultRetentionPct: 0,
      costClassRules: { warranty: 'OPEX', postWarranty: 'OPEX', capitalReplacement: 'CAPEX' },
    });
  });

  it('computes retention from contract value and percent only', () => {
    expect(retentionAmount(1_000_000, 5)).toBe(50_000);
    expect(retentionAmount(1_000_000, 0)).toBe(0);
    expect(retentionAmount(1_000_000, 150)).toBe(1_000_000);
  });
});

describe('O&M FAC gate (999737)', () => {
  const ready = {
    enabled: true,
    recommendedBy: 'om-user',
    approvedBy: 'delivery-user',
    criticalSnagsOpen: 0,
    exceptionRef: null,
    requireZeroCriticalSnags: true,
  };

  it('is ready only after O&M recommendation and independent Delivery approval', () => {
    expect(facMissing(ready)).toEqual([]);
    expect(facMissing({ ...ready, recommendedBy: null })).toContain('om_recommendation');
    expect(facMissing({ ...ready, approvedBy: null })).toContain('delivery_approval');
  });

  it('negative: recommender cannot approve and critical snags block without exception', () => {
    expect(facMissing({ ...ready, approvedBy: 'om-user' })).toContain('independent_approval');
    expect(facMissing({ ...ready, criticalSnagsOpen: 2 })).toContain('zero_critical_snags');
    expect(facMissing({ ...ready, criticalSnagsOpen: 2, exceptionRef: 'STEERING-1' }))
      .not.toContain('zero_critical_snags');
  });
});

describe('warranty fault routing (999737)', () => {
  const settings = omFacRetentionSettings({ enabled: true });

  it('routes inside DLP to the executing contractor as OPEX', () => {
    expect(warrantyFaultRoute({
      faultDate: '2026-12-26', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: null, capitalReplacement: false,
    }, settings)).toEqual({
      insideDlp: true, routeTo: 'EXECUTING_CONTRACTOR', owningUnit: 'DELIVERY',
      costClass: 'OPEX', canExecute: false,
    });
  });

  it('routes after DLP or FAC to O&M; capital replacement is CAPEX', () => {
    expect(warrantyFaultRoute({
      faultDate: '2027-02-01', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: null, capitalReplacement: false,
    }, settings).routeTo).toBe('OM');
    expect(warrantyFaultRoute({
      faultDate: '2026-12-26', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: '2026-12-20', capitalReplacement: true,
    }, settings)).toMatchObject({ insideDlp: false, routeTo: 'OM', costClass: 'CAPEX' });
  });
});
