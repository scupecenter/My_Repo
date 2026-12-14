/** PLC governance rules PLC-063..068 (carrier #3914). Pure: no database. */
import { describe, expect, it } from 'vitest';
import {
  assessPlcGovernanceFromSettings,
  resolvePlcResponsibility,
  PLC_GOVERNANCE_SETTINGS_DEFAULT,
  type PlcGovernanceSettings,
} from '../src/pmo-baseline/plc-governance';

const settings: PlcGovernanceSettings = {
  ...PLC_GOVERNANCE_SETTINGS_DEFAULT,
  enabled: true,
  matrix: [
    {
      scope_type: 'gate', scope_ref: 'G2', accountable: 'pm-1', executor: 'eng-1',
      reviewer: 'qa-1', approver: 'dir-1', consultant: ['arch-1'], informed: ['pmo-1'],
      locked: true,
    },
    {
      scope_type: 'project', scope_ref: '*', accountable: 'pm-9', executor: 'eng-9',
      reviewer: 'qa-9', approver: 'dir-9', consultant: [], informed: [],
    },
  ],
};

const base = {
  settings, scopeType: 'gate' as const, scopeRef: 'G2', decisionType: 'gate_pass',
  creatorId: 'eng-1', executorId: 'eng-1', elapsedHours: 1,
  now: '2026-12-14T10:00:00.000Z',
};

describe('plc governance: responsibility matrix (PLC-063)', () => {
  it('exact row wins, wildcard is the fallback, one accountable', () => {
    expect(resolvePlcResponsibility(settings, 'gate', 'G2').accountable).toBe('pm-1');
    expect(resolvePlcResponsibility(settings, 'project', 'P-7').accountable).toBe('pm-9');
  });
  it('a missing row refuses closed, never an invented approver', () => {
    expect(() => resolvePlcResponsibility(settings, 'stage', 'S1')).toThrow(/refusing closed/);
  });
  it('disabled settings refuse', () => {
    expect(() =>
      assessPlcGovernanceFromSettings({ ...base, settings: { ...settings, enabled: false }, votes: [] }),
    ).toThrow(/disabled/);
  });
});

describe('plc governance: quorum, majority, veto, abstention, absence (PLC-064)', () => {
  it('approves only with quorum and majority', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        { voter_id: 'dir-1', role: 'approver', vote: 'approve' },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(r.decision.verdict).toBe('approved');
    expect(r.mayApprove).toBe(true);
    expect(r.writes).toBe(false);
  });
  it('abstention does not make quorum unless stored so; absence escalates', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base, absentIds: ['dir-1'],
      votes: [
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
        { voter_id: 'qa-1', role: 'reviewer', vote: 'abstain' },
      ],
    });
    expect(r.decision.quorumMet).toBe(false);
    expect(r.decision.verdict).toBe('pending');
    expect(r.decision.absenceEffect).toBe('escalate');
  });
  it('a veto from a veto role rejects; a veto without the role is excluded', () => {
    const veto = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        { voter_id: 'dir-1', role: 'approver', vote: 'approve' },
        { voter_id: 'pm-1', role: 'accountable', vote: 'veto' },
      ],
    });
    expect(veto.decision.verdict).toBe('rejected');
    const noVeto = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        { voter_id: 'dir-1', role: 'approver', vote: 'approve' },
        { voter_id: 'qa-1', role: 'reviewer', vote: 'veto' },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(noVeto.decision.excluded[0]?.reason).toMatch(/no veto/);
    expect(noVeto.decision.verdict).toBe('approved');
  });
  it('separation: creator, executor and exception requester are blocked', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base, verifierId: 'eng-1',
      exceptionRequesterId: 'pm-1', exceptionGranterId: 'pm-1',
      votes: [
        { voter_id: 'eng-1', role: 'executor', vote: 'approve' },
        { voter_id: 'dir-1', role: 'approver', vote: 'approve' },
      ],
    });
    expect(r.decision.verdict).toBe('blocked');
    expect(r.separation.violations.length).toBe(4);
  });
});

describe('plc governance: conflict, delegation, alternate (PLC-065/066)', () => {
  it('a declared conflict bars the vote and requires an alternate', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        { voter_id: 'dir-1', role: 'approver', vote: 'approve', conflict_declared: true },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(r.conflictDelegation.alternateRequiredFor).toEqual(['dir-1']);
    expect(r.decision.quorumMet).toBe(false);
  });
  it('delegation needs scope, type, dates and ceiling; no sub-delegation', () => {
    const ok = assessPlcGovernanceFromSettings({
      ...base, amount: 5000,
      votes: [
        {
          voter_id: 'dep-1', role: 'approver', vote: 'approve', delegated_from: 'dir-1',
          delegation: {
            scope_ref: 'G2', decision_types: ['gate_pass'],
            valid_from: '2026-12-01T00:00:00.000Z', valid_to: '2026-12-20T00:00:00.000Z',
            amount_ceiling: 10000,
          },
        },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(ok.decision.verdict).toBe('approved');
    const sub = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        {
          voter_id: 'dep-2', role: 'approver', vote: 'approve', delegated_from: 'dep-1',
          delegation: {
            scope_ref: 'G2', decision_types: ['gate_pass'],
            valid_from: '2026-12-01T00:00:00.000Z', valid_to: '2026-12-20T00:00:00.000Z',
            amount_ceiling: null, subdelegated: true,
          },
        },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(sub.conflictDelegation.delegations[0]?.valid).toBe(false);
    expect(sub.decision.quorumMet).toBe(false);
  });
  it('alternate activation follows the stored mode and absence, decision-only', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        {
          voter_id: 'alt-1', role: 'approver', vote: 'approve', alternate_for: 'dir-1',
          alternate: { activation: 'automatic', absent_hours: 30, scope_ref: 'G2' },
        },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(r.alternate.activations[0]?.valid).toBe(true);
    expect(r.alternate.activations[0]?.visibleScope).toBe('decision_only');
    const early = assessPlcGovernanceFromSettings({
      ...base,
      votes: [
        {
          voter_id: 'alt-1', role: 'approver', vote: 'approve', alternate_for: 'dir-1',
          alternate: { activation: 'automatic', absent_hours: 2, scope_ref: 'G2' },
        },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(early.alternate.activations[0]?.valid).toBe(false);
  });
});

describe('plc governance: revocation and escalation (PLC-067/068)', () => {
  it('revocation after submission blocks despite the snapshot, reassigns', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base, revokedIds: ['dir-1'], snapshotVoterIds: ['dir-1', 'pm-1'],
      votes: [
        { voter_id: 'dir-1', role: 'approver', vote: 'approve' },
        { voter_id: 'pm-1', role: 'accountable', vote: 'approve' },
      ],
    });
    expect(r.revocation.blockedDespiteSnapshot).toEqual(['dir-1']);
    expect(r.revocation.reassignTo).toBe('accountable');
    expect(r.revocation.requiresAuditedDecision).toBe(true);
    expect(r.decision.quorumMet).toBe(false);
  });
  it('escalation is graded by elapsed time and a timeout never approves', () => {
    const r = assessPlcGovernanceFromSettings({
      ...base, elapsedHours: 200,
      votes: [{ voter_id: 'pm-1', role: 'accountable', vote: 'approve' }],
    });
    expect(r.escalation.currentStep).toBe('committee');
    expect(r.escalation.timeoutApproves).toBe(false);
    expect(r.decision.verdict).toBe('pending');
    expect(r.mayApprove).toBe(false);
  });
});

import { resolvePlcGovernanceLayer } from '../src/pmo-baseline/plc-governance';

describe('plc governance: unified layers over the existing quorum', () => {
  it('floors the one stored quorum by layer and references external areas', () => {
    const gate = resolvePlcGovernanceLayer({ settings, startLayer: 'gate', amount: 100 });
    expect(gate).toMatchObject({ layer: 'gate', scope_type: 'gate', quorum_area_ref: 'pmo_stage_gate' });
    expect(gate.quorum.source).toBe('pmo.plc.governance.decision');
    expect(gate.quorum.quorum_min).toBe(Math.max(settings.decision.quorum_min, 2));
    const portfolio = resolvePlcGovernanceLayer({ settings, startLayer: 'portfolio', amount: 100 });
    expect(portfolio.quorum.quorum_min).toBe(Math.max(settings.decision.quorum_min, 3));
    expect(portfolio.quorum.majority_pct).toBe(settings.decision.majority_pct);
  });
  it('escalates past an exceeded amount ceiling to the next layer', () => {
    const layered = { ...settings, layers: [
      { layer: 'project' as const, amount_ceiling: 1000, quorum_floor: 2 },
      { layer: 'programme' as const, amount_ceiling: 10000, quorum_floor: 3 },
      { layer: 'portfolio' as const, amount_ceiling: null, quorum_floor: 4 },
    ] };
    expect(resolvePlcGovernanceLayer({ settings: layered, startLayer: 'project', amount: 500 }))
      .toMatchObject({ layer: 'project', escalated_from: [] });
    expect(resolvePlcGovernanceLayer({ settings: layered, startLayer: 'project', amount: 5000 }))
      .toMatchObject({ layer: 'programme', escalated_from: ['project'] });
    expect(resolvePlcGovernanceLayer({ settings: layered, startLayer: 'project', amount: 50000 }))
      .toMatchObject({ layer: 'portfolio', escalated_from: ['project', 'programme'] });
  });
});
