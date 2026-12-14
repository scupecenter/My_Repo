/** PLC Ask draft contract (carrier #3799): PLC-075/091/093. Pure. */
import { describe, expect, it } from 'vitest';
import {
  buildPlcAskProposal,
  plcAskApplyDecision, buildPmiReportAskContext,
} from '../src/ask/plc-ask-draft-contract';

describe('plc ask draft contract', () => {
  it('proposal is sourced, diffed and never official', () => {
    const p = buildPlcAskProposal({
      requesterAuthorized: true, proposalKey: 'p1',
      claims: [{ text: 'gate at risk', sourceRef: 'gate:1' }],
      diff: [{ field: 'owner', from: null, to: 'u1', source: 'request:1', confidence: 0.9 }],
    });
    expect(p.mode).toBe('proposal_only');
    expect(p.official).toBe(false);
    expect(() => buildPlcAskProposal({
      requesterAuthorized: true, proposalKey: 'p1', claims: [{ text: 'x' }], diff: [],
    })).toThrow(/source/);
    expect(() => buildPlcAskProposal({
      requesterAuthorized: false, proposalKey: 'p1', claims: [], diff: [],
    })).toThrow(/permission/);
  });

  it('applying needs a second key and checks; never external/approve/activate', () => {
    expect(plcAskApplyDecision({ proposalKey: 'p1' }).decision).toBe('proposal_only');
    expect(plcAskApplyDecision({
      proposalKey: 'p1', actionKey: 'a1', authorizedAck: true, permissionOk: true, versionOk: true,
    }).decision).toBe('apply_internal_draft');
    expect(() => plcAskApplyDecision({
      proposalKey: 'p1', actionKey: 'p1', authorizedAck: true, permissionOk: true, versionOk: true,
    })).toThrow(/two separate keys/);
    expect(() => plcAskApplyDecision({ proposalKey: 'p1', external: true })).toThrow(/externally/);
    expect(() => plcAskApplyDecision({ proposalKey: 'p1', approve: true })).toThrow(/never approves/);
    expect(() => plcAskApplyDecision({ proposalKey: 'p1', activate: true })).toThrow(/never activates/);
  });
});

describe('PMI report Ask context (topic 9)', () => {
  const base = {
    requesterAuthorized: true, templateKey: 'exception', projectRef: 'P1', period: '2026-12',
    dedupeKey: 'pmi-report:exception:P1:2026-12:pmo_metrics@1',
    decisionRef: 'decision:42', toleranceRef: 'tol:cost',
    claims: [{ text: 'cost +12%', sourceRef: 'report:pmo_metrics' }],
    lineage: [{ report_key: 'pmo_metrics', as_of: '2026-12-14T10:00:00Z', definition_version: 1 }],
  };
  it('builds a sourced proposal-only context with matching decision', () => {
    const c = buildPmiReportAskContext({ ...base, claimedDecisionRef: 'decision:42', surface: 'mobile' });
    expect(c.mode).toBe('proposal_only');
    expect(c.official).toBe(false);
    expect(c.surface).toBe('mobile');
    expect(c.suggested_questions.length).toBeGreaterThan(0);
  });
  it('refuses a mismatched decision, a missing tolerance and an unsourced claim', () => {
    expect(() => buildPmiReportAskContext({ ...base, claimedDecisionRef: 'decision:99' }))
      .toThrow(/does not match/);
    expect(() => buildPmiReportAskContext({ ...base, toleranceRef: null })).toThrow(/tolerance/);
    expect(() => buildPmiReportAskContext({ ...base, claims: [{ text: 'x' }] })).toThrow(/source/);
    expect(() => buildPmiReportAskContext({ ...base, requesterAuthorized: false })).toThrow(/permission/);
  });
  it('checkpoint context needs its stage reference', () => {
    expect(() => buildPmiReportAskContext({ ...base, templateKey: 'checkpoint' })).toThrow(/stage/);
    const c = buildPmiReportAskContext({ ...base, templateKey: 'checkpoint', stageRef: 'stage:execution' });
    expect(c.stage_ref).toBe('stage:execution');
  });
});
