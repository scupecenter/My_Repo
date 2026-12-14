import { describe, expect, it } from 'vitest';
import { initiationPayload, sustainabilityPayload, type InitiationForm, type SustainabilityForm } from './PmoBusinessCasePanel';

const empty: SustainabilityForm = {
  key: '', value: '', unit: '', baseline: '', target: '', source: '', decision: '',
  ethicsStatus: 'not_started', reviewerId: '', conflictsDeclared: false, ethicsDecision: '',
};

/** Sustainability/ethics form acceptance: untouched sends nothing (gates off
 * keep working); a filled metric carries value+unit+baseline+target+source+
 * gate decision, and ethics carries status+reviewer+conflicts+decision. */
describe('sustainabilityPayload', () => {
  it('sends nothing while the section is untouched', () => {
    expect(sustainabilityPayload(empty)).toEqual({ sustainability_metrics: [], ethics_review: null });
  });
  it('carries a sourced metric and a cleared ethics review', () => {
    const out = sustainabilityPayload({ ...empty,
      key: 'co2e', value: '12.5', unit: 'tCO2e', baseline: '20', target: '10',
      source: 'site ESG assessment 2026', decision: 'gate 2 approval',
      ethicsStatus: 'cleared', reviewerId: '10000000-0000-4000-8000-000000000001',
      conflictsDeclared: true, ethicsDecision: 'no conflict found' });
    expect(out.sustainability_metrics).toEqual([{ key: 'co2e', value: 12.5, unit: 'tCO2e',
      source: 'site ESG assessment 2026', decision: 'gate 2 approval', baseline: 20, target: 10 }]);
    expect(out.ethics_review).toEqual({ status: 'cleared',
      reviewer_id: '10000000-0000-4000-8000-000000000001', conflicts_declared: true,
      decision: 'no conflict found' });
  });
});

describe('initiationPayload', () => {
  const emptyIni: InitiationForm = { problem: '', assumption: '', sponsorId: '', executiveId: '',
    seniorUserId: '', seniorSupplierId: '', pmId: '', purpose: '', scope: '', mandate: '',
    budgetCap: '', costTolerance: '10' };
  it('sends nothing while untouched', () => {
    expect(initiationPayload(emptyIni)).toEqual({});
  });
  it('carries lead Sponsor, Executive, Senior User/Supplier, PM and Charter limits', () => {
    const out = initiationPayload({ ...emptyIni, problem: 'Activation delays',
      assumption: 'Demand holds', sponsorId: 's1', executiveId: 'e1', seniorUserId: 'u1',
      seniorSupplierId: 'v1', pmId: 'pm1', purpose: 'Deliver capacity', scope: 'All regions',
      mandate: 'Inside tolerance', budgetCap: '2000' }) as {
      initiation: { sponsors: unknown; charter: { executive_id: string; senior_user_id: string;
        senior_supplier_id: string; pm_id: string; signed_by_sponsor: boolean;
        financial: { budget_cap: number } } } };
    expect(out.initiation.sponsors).toEqual([{ user_id: 's1', lead: true, deputy_id: null }]);
    expect(out.initiation.charter).toMatchObject({ executive_id: 'e1', senior_user_id: 'u1',
      senior_supplier_id: 'v1', pm_id: 'pm1' });
    expect(out.initiation.charter.financial.budget_cap).toBe(2000);
    expect(out.initiation.charter.signed_by_sponsor).toBe(false);
  });
});
