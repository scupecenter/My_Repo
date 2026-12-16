/** Initiation stakeholder/configuration/change rules (#3915). Pure. */
import { describe, expect, it } from 'vitest';
import {
  CHANGE_AUTOMATION_DEFAULTS,
  assessInitiationContext,
  assertInitiationChangeRequest,
  decideInitiationChange,
  engagementStrategy,
  planInitiationApply,
  releaseInitiationCommunication,
  supersedeConfigurationItem,
  type ConfigurationItem,
  type InitiationChangeRequest,
  type InitiationStakeholder,
} from '../src/pmo-features/initiation-stakeholder-configuration-rules';

const stakeholder: InitiationStakeholder = {
  id: 'sh-1', projectCode: 'PMIS-1', phaseCode: 'initiation',
  name: 'Sponsor', role: 'sponsor', influence: 5, interest: 4,
  ownerId: 'pm-1', channel: 'in-app', cadence: 'weekly',
  decisionRights: ['approve charter'],
};
const item: ConfigurationItem = {
  id: 'ci-1', projectCode: 'PMIS-1', name: 'Scope statement', kind: 'document',
  version: 1, state: 'approved', ownerId: 'pm-1', baselineVersion: 1,
  relations: [], approvedBy: 'sponsor-1',
};
const impacts = Object.fromEntries(
  ['feasibility', 'scope', 'time', 'cost', 'quality', 'risk', 'gates',
    'milestones', 'wbs', 'sequence', 'contracts'].map((d) => [d, `${d} assessed`]),
);
const change: InitiationChangeRequest = {
  id: 'cr-1', projectCode: 'PMIS-1', title: 'Add region B',
  justification: 'Sponsor mandate expanded the rollout',
  scopeIn: ['region B survey'], scopeOut: ['core network'],
  impacts, configurationItemIds: ['ci-1'], notifyStakeholderIds: ['sh-1'],
  requestedBy: 'pm-1', currentBaselineVersion: 1,
};

describe('stakeholder/communications initiation context', () => {
  it('derives the engagement strategy and refuses ownerless stakeholders', () => {
    expect(engagementStrategy(5, 4)).toBe('manage-closely');
    expect(engagementStrategy(2, 2)).toBe('monitor');
    expect(() => assessInitiationContext({
      stakeholders: [{ ...stakeholder, ownerId: '' }],
      communications: [], configurationItems: [], change: null,
    })).toThrow(/owner/);
  });

  it('a planned communication sends nothing until an authorized release', () => {
    const planned = {
      id: 'cm-1', projectCode: 'PMIS-1', stakeholderIds: ['sh-1'],
      subject: 'Initiation kickoff', channel: 'in-app' as const, state: 'planned' as const,
    };
    expect(() => releaseInitiationCommunication(planned, ['sh-1'], 'pm-1', []))
      .toThrow(/approvals\.approve/);
    const released = releaseInitiationCommunication(
      planned, ['sh-1'], 'boss-1', ['approvals.approve']);
    expect(released.state).toBe('released');
    expect(() => releaseInitiationCommunication(planned, ['sh-9'], 'boss-1', ['approvals.approve']))
      .toThrow(/outside the initiation context/);
  });
});

describe('configuration management', () => {
  it('supersedes an approved item with a new version, keeping the previous', () => {
    const { superseded, next } = supersedeConfigurationItem(
      item, { name: 'Scope statement v2' }, 'sponsor-1', 2);
    expect(superseded.state).toBe('superseded');
    expect(next.version).toBe(2);
    expect(next.baselineVersion).toBe(2);
    expect(() => supersedeConfigurationItem(
      { ...item, state: 'draft', approvedBy: undefined }, {}, 'sponsor-1', 2,
    )).toThrow(/only an approved/);
  });
});

describe('justified change request', () => {
  it('refuses unjustified or partially assessed changes', () => {
    expect(() => assertInitiationChangeRequest({ ...change, justification: '' }))
      .toThrow(/justification/);
    expect(() => assertInitiationChangeRequest({
      ...change, impacts: { scope: 'only scope' },
    })).toThrow(/assesses impact/);
    expect(() => assertInitiationChangeRequest({
      ...change, scopeOut: ['region B survey'],
    })).toThrow(/overlap/);
  });

  it('approval creates the next version and fires only declared triggers', () => {
    expect(() => decideInitiationChange(
      change, 'approved', 'pm-1', 'self', CHANGE_AUTOMATION_DEFAULTS,
    )).toThrow(/never decides/);
    const approved = decideInitiationChange(
      change, 'approved', 'ccb-chair', 'mandate accepted', CHANGE_AUTOMATION_DEFAULTS);
    expect(approved.newBaselineVersion).toBe(2);
    expect(approved.previousBaselineVersion).toBe(1);
    expect(approved.triggersFired).toContain('refreeze-baseline');
    expect(approved.triggersFired).toContain('notify-stakeholders');
    const rejected = decideInitiationChange(
      change, 'rejected', 'ccb-chair', 'not now', CHANGE_AUTOMATION_DEFAULTS);
    expect(rejected.newBaselineVersion).toBeNull();
    expect(rejected.triggersFired).toEqual(['notify-stakeholders']);
  });

  it('assesses the whole context together and writes/sends nothing', () => {
    const result = assessInitiationContext({
      stakeholders: [stakeholder],
      communications: [{
        id: 'cm-1', projectCode: 'PMIS-1', stakeholderIds: ['sh-1'],
        subject: 'Kickoff', channel: 'in-app', state: 'planned',
      }],
      configurationItems: [item],
      change,
    });
    expect(result.writes).toBe(false);
    expect(result.sends).toBe(false);
    expect(result.stakeholders[0]?.strategy).toBe('manage-closely');
    expect(() => assessInitiationContext({
      stakeholders: [stakeholder], communications: [], configurationItems: [item],
      change: { ...change, configurationItemIds: ['ci-9'] },
    })).toThrow(/unknown configuration items/);
  });

  it('returns relations, automation, dashboard and AI limits; decision needs a real grant', () => {
    const base = {
      stakeholders: [stakeholder],
      communications: [{
        id: 'cm-1', projectCode: 'PMIS-1', stakeholderIds: ['sh-1'],
        subject: 'Initiation kickoff', channel: 'in-app' as const, state: 'planned' as const,
      }],
      configurationItems: [item],
      change,
    };
    const result = assessInitiationContext({
      ...base,
      actor: { userId: 'pm-1', grants: ['change_control.view'], proposedByAi: true },
    });
    expect(result.ai).toEqual({
      proposedByAi: true, actorUserId: 'pm-1', aiCanApprove: false, aiCanSend: false,
    });
    expect(result.relations.changeConfigurationItemIds).toEqual(['ci-1']);
    expect(result.automation.triggersDeclared).toContain('refreeze-baseline');
    expect(result.automation.triggersFired).toEqual([]);
    expect(result.automation.lockedGuards.automationNeedsApprovedChange).toBe(true);
    expect(result.dashboard.byStrategy['manage-closely']).toBe(1);
    expect(result.dashboard.configurationItems.approved).toBe(1);
    expect(result.dashboard.change.approvalsNeeded).toEqual(['approvals.approve']);
    expect(result.dashboard.change.triggersPending).toContain('notify-stakeholders');
    // AI drafting outside the requesting user permissions is refused.
    expect(() => assessInitiationContext({
      ...base, actor: { userId: 'pm-1', grants: [], proposedByAi: true },
    })).toThrow(/within the requesting user permissions/);
    // The requester never decides, and a decider needs the grant.
    expect(() => assessInitiationContext({
      ...base,
      actor: { userId: 'pm-1', grants: ['approvals.approve'] },
      decision: { decision: 'approved', decidedBy: 'pm-1', reason: 'self' },
    })).toThrow(/never decides/);
    expect(() => assessInitiationContext({
      ...base,
      actor: { userId: 'ccb-chair', grants: ['change_control.view'] },
      decision: { decision: 'approved', decidedBy: 'ccb-chair', reason: 'ok' },
    })).toThrow(/needs approvals\.approve/);
    expect(() => assessInitiationContext({
      ...base,
      actor: { userId: 'ccb-chair', grants: ['approvals.approve'] },
      decision: { decision: 'approved', decidedBy: 'someone-else', reason: 'ok' },
    })).toThrow(/signed-in user/);
    const decided = assessInitiationContext({
      ...base,
      actor: { userId: 'ccb-chair', grants: ['approvals.approve'] },
      decision: { decision: 'approved', decidedBy: 'ccb-chair', reason: 'mandate accepted' },
    });
    expect(decided.decision?.newBaselineVersion).toBe(2);
    expect(decided.automation.triggersFired).toContain('supersede-configuration-items');
    expect(decided.dashboard.change.decision).toBe('approved');
    expect(decided.dashboard.change.triggersPending).toEqual([]);
    expect(decided.writes).toBe(false);
    expect(decided.sends).toBe(false);
  });
});

describe('live apply plan (existing doors only)', () => {
  const base = {
    actorId: 'ccb-chair', grants: ['approvals.approve'], change,
    hasBaselineVersion: true, settings: CHANGE_AUTOMATION_DEFAULTS,
  };
  it('approved change writes decision, supersede, refreeze and notices; not undoable', () => {
    const plan = planInitiationApply({
      ...base, proposedByAi: false, decision: 'approved', releaseCommunicationIds: [],
    });
    expect(plan.writes).toContain('change-decision');
    expect(plan.writes).toContain('supersede-configuration-items');
    expect(plan.writes).toContain('baseline-refreeze');
    expect(plan.writes).toContain('notify-stakeholders');
    expect(plan.undoable).toBe(false);
    expect(plan.draftOnly).toBe(false);
  });
  it('AI proposal applies as drafts only: decision and release refused', () => {
    const plan = planInitiationApply({
      ...base, proposedByAi: true, decision: null, releaseCommunicationIds: [],
    });
    expect(plan.draftOnly).toBe(true);
    expect(plan.writes).not.toContain('change-decision');
    expect(plan.undoable).toBe(true);
    expect(() => planInitiationApply({
      ...base, proposedByAi: true, decision: 'approved', releaseCommunicationIds: [],
    })).toThrow(/draft only/);
    expect(() => planInitiationApply({
      ...base, proposedByAi: true, decision: null, releaseCommunicationIds: ['cm-1'],
    })).toThrow(/draft only/);
  });
  it('release and decision need a real approve grant; requester never decides', () => {
    expect(() => planInitiationApply({
      ...base, grants: [], proposedByAi: false, decision: null,
      releaseCommunicationIds: ['cm-1'],
    })).toThrow(/approvals\.approve/);
    expect(() => planInitiationApply({
      ...base, actorId: 'pm-1', proposedByAi: false, decision: 'approved',
      releaseCommunicationIds: [],
    })).toThrow(/never decides/);
    const released = planInitiationApply({
      ...base, proposedByAi: false, decision: null, releaseCommunicationIds: ['cm-1'],
    });
    expect(released.writes).toContain('release-communications');
    expect(released.writes).toContain('notify-stakeholders');
  });
});
