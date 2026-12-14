import { describe, expect, it } from 'vitest';
import { initiationPayload, sustainabilityPayload, type InitiationForm, type SustainabilityForm } from './PmoBusinessCasePanel';

const empty: SustainabilityForm = {
  key: '', value: '', unit: '', baseline: '', target: '', source: '', decision: '',
  category: '', lifecycleStage: '', impactDirection: '', measurementMethod: '', factorRef: '',
  ethicsStatus: 'not_started', reviewerId: '', conflictsDeclared: false, ethicsDecision: '',
  codeVersion: '', codeOwnerId: '', codeDocumentRef: '', declarantId: '', declarantRole: '',
  declarationDue: '', declaredAt: '', declarationConflict: 'none',
  conflictId: '', conflictPersonId: '', conflictSupplierId: '', conflictDescription: '',
  conflictDeclared: false, conflictSeverity: 'high', escalationOwnerId: '',
  criterionKey: '', criterionLabel: '', criterionWeight: '100', criterionMethod: '',
  assessmentSupplierId: '', assessmentVerdict: 'pass', assessmentEvidence: '',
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

describe('PMI-08 ethics register payload', () => {
  it('carries code version, declaration, conflict, criterion and supplier assessment', () => {
    const out = sustainabilityPayload({ ...empty,
      key: 'co2e', value: '12', unit: 'tCO2e', source: 'fuel invoices', decision: 'gate',
      category: 'environmental', lifecycleStage: 'operate', impactDirection: 'negative',
      measurementMethod: 'ISO 14064', factorRef: 'factor:diesel-2026',
      ethicsStatus: 'in_review', reviewerId: 'rev', ethicsDecision: 'reviewing',
      codeVersion: 'v3', codeOwnerId: 'owner', codeDocumentRef: 'doc:code-v3',
      declarantId: 'p1', declarantRole: 'buyer', declarationDue: '2027-01-01',
      declaredAt: '2026-12-14', conflictId: 'c1', conflictPersonId: 'p1',
      conflictSupplierId: 'sup1', conflictDescription: 'family link', escalationOwnerId: 'owner',
      criterionKey: 'carbon', criterionLabel: 'Carbon', criterionMethod: 'inventory',
      assessmentSupplierId: 'sup1', assessmentEvidence: 'audit:sup1' }) as {
      sustainability_metrics: Record<string, unknown>[];
      ethics_review: { code_of_conduct: { version: string };
        declarations: Record<string, unknown>[]; conflicts: Record<string, unknown>[];
        supplier_criteria: { weight: number }[];
        supplier_assessments: Record<string, unknown>[] } };
    expect(out.sustainability_metrics[0]).toMatchObject({ category: 'environmental',
      lifecycle_stage: 'operate', factor_ref: 'factor:diesel-2026' });
    expect(out.ethics_review.code_of_conduct.version).toBe('v3');
    expect(out.ethics_review.declarations[0]).toMatchObject({ person_id: 'p1', code_version: 'v3' });
    expect(out.ethics_review.conflicts[0]).toMatchObject({ id: 'c1', declared: false, owner_id: 'owner' });
    expect(out.ethics_review.supplier_criteria[0].weight).toBe(100);
    expect(out.ethics_review.supplier_assessments[0]).toMatchObject({ supplier_id: 'sup1', verdict: 'pass' });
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
