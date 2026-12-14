import { describe, expect, it } from 'vitest';
import { sustainabilityPayload, type SustainabilityForm } from './PmoBusinessCasePanel';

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
