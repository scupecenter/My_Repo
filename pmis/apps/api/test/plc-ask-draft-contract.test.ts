/** PLC Ask draft contract (carrier #3799): PLC-075/091/093. Pure. */
import { describe, expect, it } from 'vitest';
import {
  buildPlcAskProposal,
  plcAskApplyDecision,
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
