import { describe, expect, it } from 'vitest';
import { EMPTY_STRUCTURED, structuredReportPayload, sustainabilityReportPayload, type SustainabilityReportForm } from './PmiReportingPanel';

const empty: SustainabilityReportForm = {
  businessCaseRef: '',
  esgPicture: '', energyCarbon: '', actions: '',
  ethicsDeclarations: '', conflictOfInterest: '', supplierCriteria: '', lifecycleImpact: '',
};

/** Sustainability report acceptance: untouched sends nothing; a filled form
 * carries the sourced metric (unit/source/factor) and the three narrative
 * sections the template requires, so assembly can complete. */
describe('sustainabilityReportPayload', () => {
  it('sends nothing while untouched', () => {
    expect(sustainabilityReportPayload(empty)).toEqual({ narratives: {} });
  });
  it('carries only the business-case reference and narratives, no counts', () => {
    const out = sustainabilityReportPayload({ ...empty,
      businessCaseRef: '10000000-0000-4000-8000-000000000001',
      esgPicture: 'picture', actions: 'actions' }) as { narratives: Record<string, string>; business_case_ref?: string; metrics?: unknown; ethics?: unknown };
    expect(out).toEqual({ narratives: { esg_picture: 'picture', actions: 'actions' },
      business_case_ref: '10000000-0000-4000-8000-000000000001' });
    expect(out.metrics).toBeUndefined();
    expect(out.ethics).toBeUndefined();
  });
});

/** Initiation-side structured payloads: untouched sends empty objects the
 *  server names missing; filled fields carry refs/figures only. */
describe('structuredReportPayload', () => {
  it('initiation carries gate, quorum and sourced benefit figures', () => {
    expect(structuredReportPayload('initiation', EMPTY_STRUCTURED)).toEqual({ initiation: {} });
    const out = structuredReportPayload('initiation', { ...EMPTY_STRUCTURED,
      gateRef: 'gate:1', gateDue: '2027-01-31', committeeRefs: 'decision:1, decision:2',
      quorumRequired: '5', quorumPresent: '5', benefitPlanned: '100', benefitActual: '90',
      benefitUnit: 'kUSD', benefitSource: 'business-case:P1', nextCheckpoint: '2027-01-15' });
    expect(out).toEqual({ initiation: { next_gate_ref: 'gate:1', next_gate_due: '2027-01-31',
      committee_decision_refs: ['decision:1', 'decision:2'], quorum_required: 5, quorum_present: 5,
      benefit_planned: 100, benefit_actual: 90, benefit_unit: 'kUSD',
      benefit_source_ref: 'business-case:P1', next_checkpoint: '2027-01-15' } });
  });
  it('acceptance/handover/benefits payloads', () => {
    expect(structuredReportPayload('acceptance', { ...EMPTY_STRUCTURED,
      criteriaTotal: '20', criteriaMet: '19', signoffRef: 'signoff:ops' }))
      .toEqual({ acceptance: { criteria_total: 20, criteria_met: 19, signoff_ref: 'signoff:ops' } });
    expect(structuredReportPayload('handover', { ...EMPTY_STRUCTURED,
      receiver: 'ops', assetRefs: 'doc:1, asset:2', followOn: 'watch' }))
      .toEqual({ handover: { receiver: 'ops', asset_refs: ['doc:1', 'asset:2'], follow_on: 'watch' } });
    expect(structuredReportPayload('benefits_realisation', { ...EMPTY_STRUCTURED,
      benefitCode: 'savings', benefitPlanned: '50', benefitActual: '55',
      benefitUnit: 'kUSD', benefitSource: 'finance:2026', deviationNote: 'd', forecastNote: 'f' }))
      .toEqual({ narratives: { deviation: 'd', forecast: 'f' }, benefits: [{
        code: 'savings', planned: 50, actual: 55, unit: 'kUSD', source_ref: 'finance:2026' }] });
  });
});
