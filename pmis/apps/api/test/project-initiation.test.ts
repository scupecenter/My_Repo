import { describe, expect, it } from 'vitest';
import { runPlc22 } from '../src/pmo-path/plc-creation22/creation22.dispatch';
import {
  INITIATION_ITEMS, INITIATION_OPS, assessAiInitiationDraft, assessInitiationCard,
  assessInitiationRoleAction, assessSteeringCommittee, assessSteeringDecision,
  buildInitiationContext, buildInitiationGeneratedViews,
} from '../src/pmo-path/plc-creation22/project-initiation';

/** Project initiation on #3916: one form, one draft, card with owner
 *  links, frozen approval separate from activation, Steering Committee on
 *  the existing gate/quorum engine, AI/Ask draft only. */
function fakeStore() {
  const records: Array<Record<string, unknown>> = [];
  let n = 0;
  return {
    records,
    require: () => undefined,
    listRecords: async (item: string, kind?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind)),
    saveRecord: async (input: Record<string, unknown>) => {
      const r = { id: `rec-${++n}`, item_code: input.item, kind: input.kind,
        status: input.status ?? 'open', title: input.title ?? '',
        payload: input.payload ?? {}, links: input.links ?? [] };
      records.push(r);
      return r;
    },
    notify: async () => ({}),
  };
}
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false },
  grants: ['deliverables.edit', 'approvals.approve'] } as never;
const settings = { autoApproveDefault: false,
  initiationRequireSteeringForActivation: true,
  initiationRequirePlcCopyForActivation: true,
  initiationRequireCardCompleteForSubmit: true };

describe('project initiation', () => {
  it('exposes typed initiation operations on the same form', () => {
    expect(INITIATION_OPS.map((o) => o.op)).toEqual([
      'initiation-card', 'initiation-generated-views', 'steering-committee',
      'steering-decision', 'initiation-role-matrix', 'ai-initiation-draft',
      'initiation-context']);
  });

  it('accepted request resumes the same single draft; first save captured', async () => {
    const store = fakeStore();
    const body = { requestId: 'req-1', idempotencyKey: 'k1', entryPoint: 'pmo',
      code: 'PMIS-2', title: 'Site B', projectType: 'rollout', size: 'large',
      riskLevel: 'high', portfolio: 'north', source: 'accepted-request',
      plcTemplate: 'telecom', plcTemplateVersion: 'v3' };
    const opened = await runPlc22(store as never, ctx, 'draft-open', body, settings) as Record<string, unknown>;
    expect(opened.decision).toBe('draft_opened');
    expect(opened.firstSaveComplete).toBe(true);
    expect(opened.sameForm).toBe('/pmo/plc-creation');
    const resumed = await runPlc22(store as never, ctx, 'draft-open',
      { ...body, entryPoint: 'projects-list' }, settings) as Record<string, unknown>;
    expect(resumed.decision).toBe('resumed_same_draft');
    expect(resumed.draftId).toBe(opened.draftId);
    expect(store.records).toHaveLength(1);
  });

  it('card: mandatory/optional/not-applicable/exempted with owner links, no copied plans', () => {
    const card = assessInitiationCard({ size: 'small', riskLevel: 'low', entries: [
      { key: 'identity', ownerRecordId: 'draft-1' },
      { key: 'business_case', ownerRecordId: 'bc-1', owner: 'sponsor-1' },
      { key: 'budget_funding', state: 'exempted', reason: 'internal',
        exemptionApprover: 'cfo', exemptionExpiresAt: '2999-01-01' },
      { key: 'procurement', state: 'not_applicable', reason: 'in-house delivery' },
      { key: 'acceptance', state: 'exempted', reason: 'skip',
        exemptionApprover: 'x', exemptionExpiresAt: '2999-01-01' },
    ] }) as { complete: boolean; deficiencies: Array<Record<string, unknown>>; plansCopiedIntoCard: boolean };
    expect(card.plansCopiedIntoCard).toBe(false);
    expect(card.complete).toBe(false);
    const keys = card.deficiencies.map((d) => d.key);
    expect(keys).toContain('scope');
    expect(keys).toContain('acceptance'); // never exempted
    expect(keys).not.toContain('budget_funding');
    expect(keys).not.toContain('procurement');
    expect(String(card.deficiencies[0]?.link)).toContain('initiation=');
  });

  it('expired exemption satisfies nothing', () => {
    const card = assessInitiationCard({ entries: [
      { key: 'budget_funding', state: 'exempted', reason: 'r',
        exemptionApprover: 'a', exemptionExpiresAt: '2000-01-01' },
    ] }) as { deficiencies: Array<Record<string, unknown>> };
    expect(card.deficiencies.map((d) => d.key)).toContain('budget_funding');
  });

  it('Brief/Charter/PID are generated views over the frozen version', () => {
    const draft = buildInitiationGeneratedViews({ projectCode: 'P1', title: 'T' });
    expect(draft.issuable).toBe(false);
    const views = buildInitiationGeneratedViews({ projectCode: 'P1', title: 'T',
      frozenVersion: 'v1', ownerId: 'o1', sponsorId: 's1', scopeIn: ['sites'],
      plcTemplate: 'telecom', plcTemplateVersion: 'v3' }) as Record<string, Record<string, unknown>>;
    expect(views.issuable).toBe(true);
    for (const k of ['brief', 'charter', 'pid']) {
      expect(views[k]?.generatedOnly).toBe(true);
      expect(views[k]?.editableInPlace).toBe(false);
      expect(String(views[k]?.fingerprint)).toHaveLength(64);
    }
    const stages = (views.charter?.plc as Record<string, unknown>).stages as Array<Record<string, unknown>>;
    expect(stages.length).toBeGreaterThan(0);
    expect(stages[0]?.gateKey).toBeTruthy();
  });

  it('Steering Committee formation and decisions on existing gate/quorum only', () => {
    const incomplete = assessSteeringCommittee({ members: [{ userId: 'a', role: 'chair' }] });
    expect(incomplete.formed).toBe(false);
    const committee = assessSteeringCommittee({ members: [
      { userId: 'a', role: 'chair' }, { userId: 'b', role: 'sponsor' },
      { userId: 'c', role: 'member' }, { userId: 'd', role: 'project_manager' },
      { userId: 'e', role: 'secretary' }] });
    expect(committee.formed).toBe(true);
    expect(committee.decisionEngine).toBe('existing_gate_quorum');
    expect(committee.parallelEngine).toBe(false);
    const refused = assessSteeringDecision({ committeeFormed: true,
      presentVoting: 3, quorumNeeded: 2, decision: 'go', reason: 'ready' });
    expect(refused.recorded).toBe(false); // no engine reference
    const preview = assessSteeringDecision({ committeeFormed: true,
      presentVoting: 3, quorumNeeded: 2, gateDecisionId: 'gate-1',
      quorumMetOnEngine: true, decision: 'go', reason: 'ready' });
    expect(preview.recorded).toBe(false);
    expect(preview.previewOnly).toBe(true);
    const recorded = assessSteeringDecision({ committeeFormed: true,
      presentVoting: 3, quorumNeeded: 2, gateDecisionId: 'gate-1',
      quorumMetOnEngine: true, decision: 'go', reason: 'ready',
      liveVotesVerified: true });
    expect(recorded.recorded).toBe(true);
    expect(recorded.createsGateDecision).toBe(false);
  });

  it('role matrix: AI draft only, creator never approves', () => {
    expect(assessInitiationRoleAction({ role: 'ai_ask', action: 'activate' }).decision)
      .toBe('refused_ai_draft_only');
    expect(assessInitiationRoleAction({ role: 'ai_ask', action: 'ai_propose_draft' }).decision)
      .toBe('allowed');
    expect(assessInitiationRoleAction({ role: 'steering_chair',
      action: 'approve_frozen', creator: 'u1', actor: 'u1' }).decision)
      .toBe('refused_creator_cannot_approve');
    expect(assessInitiationRoleAction({ role: 'viewer', action: 'submit' }).decision)
      .toBe('refused_by_matrix');
  });

  it('AI/Ask draft: values/place/attributes/relations/diff/sources, human review', () => {
    const base = { proposedValues: 'size=large', place: 'initiation-card',
      attributes: 'riskLevel', relations: 'portfolio north',
      diff: 'size medium -> large', sources: 'demand req-1' };
    expect(assessAiInitiationDraft({ ...base, requestedAction: 'activate' }).decision)
      .toBe('draft_proposal_incomplete');
    expect(assessAiInitiationDraft({ ...base, requestedAction: 'propose_draft' }).decision)
      .toBe('draft_proposal_only');
    const approved = assessAiInitiationDraft({ ...base,
      requestedAction: 'propose_draft', reviewer: 'pm-1',
      reviewerPermitted: true, reviewDecision: 'approve' });
    expect(approved.decision).toBe('draft_approved_by_human');
    expect(approved.applied).toBe(false);
    expect(assessAiInitiationDraft({ proposedValues: 'x' }).decision)
      .toBe('draft_proposal_incomplete');
  });

  it('frozen approval separate from activation; direct active refused; readiness gates', async () => {
    const store = fakeStore();
    const direct = await runPlc22(store as never, ctx, 'submit-freeze', {
      project: 'P1', plcVersion: 'v3', matrixVersion: 'm2',
      decisionPath: 'steering', pinnedPolicy: 'pol-7', creator: 'u1',
      targetState: 'active' }, settings) as Record<string, unknown>;
    expect(direct.decision).toBe('refused_direct_activation');
    const blocked = await runPlc22(store as never, ctx, 'activation-readiness', {
      approved: true, owner: 'o1', members: 'a,b', datesReady: true,
      budgetReady: true }, settings) as Record<string, unknown>;
    expect(blocked.decision).toBe('approved_inactive_outside_execution');
    expect(blocked.missing).toEqual(expect.arrayContaining(
      ['steering-committee', 'plc-project-copy', 'initiation-card']));
    const ready = await runPlc22(store as never, ctx, 'activation-readiness', {
      approved: true, owner: 'o1', members: 'a,b', datesReady: true,
      budgetReady: true, steeringReady: true, plcCopyReady: true,
      initiationComplete: true }, settings) as Record<string, unknown>;
    expect(ready.decision).toBe('ready_to_activate');
  });

  it('PMO/Dashboard context excludes preparation from execution', () => {
    const c = buildInitiationContext({ state: 'approved-inactive',
      mandatoryOpen: 2, nextGate: 'planning_gate', steeringFormed: true });
    expect(c.pmoQueue).toBe('initiation_queue');
    expect(c.excludedFrom).toContain('indicators');
    expect(String(c.acceptanceContext)).toContain('go-live never substitutes');
  });

  it('INIT-01 tailoring: locked entries never downgrade, NA or exempt; settings raise', () => {
    expect(INITIATION_ITEMS.steeringCommittee).toBe('INIT-06');
    expect(INITIATION_ITEMS.unifiedReferenceTotal).toBe(429);
    const card = assessInitiationCard({ size: 'small', riskLevel: 'low',
      projectType: 'external regulatory service',
      settings: { initiationMandatoryKeys: ['resources'] },
      entries: [
        { key: 'acceptance', level: 'optional', state: 'not_applicable', reason: 'skip' },
        { key: 'steering_committee', level: 'optional' },
      ] }) as { initiationItem: string;
        rows: Array<Record<string, unknown>>;
        deficiencies: Array<Record<string, unknown>> };
    expect(card.initiationItem).toBe('INIT-01');
    const row = (k: string) => card.rows.find((r) => r.key === k)!;
    expect(row('acceptance').level).toBe('mandatory');
    expect(row('procurement').level).toBe('mandatory');
    expect(row('stakeholders').level).toBe('mandatory');
    expect(row('handover_closure').level).toBe('mandatory');
    expect(row('resources').level).toBe('mandatory');
    expect(card.deficiencies.map((d) => d.key)).toContain('acceptance');
    expect(card.deficiencies.map((d) => d.key)).toContain('steering_committee');
  });

  it('INIT-06 steering: delegate, substitute and conflict recusal', async () => {
    const committee = assessSteeringCommittee({ members: [
      { userId: 'a', role: 'chair' }, { userId: 'b', role: 'executive' },
      { userId: 'c', role: 'member' }, { userId: 'd', role: 'project_manager' },
      { userId: 'e', role: 'secretary' },
      { userId: 'f', role: 'member', delegateFor: 'c' },
      { userId: 'g', role: 'member', substituteFor: 'b' },
      { userId: 'h', role: 'observer', conflictDeclared: true }] }) as
      Record<string, unknown>;
    expect(committee.formed).toBe(true);
    expect(committee.initiationItem).toBe('INIT-06');
    expect(committee.explicitNewItem).toBe(true);
    expect(committee.unifiedReferenceTotal).toBe(429);
    expect(committee.votingMembers).toBe(3);
    const bad = assessSteeringCommittee({ members: [
      { userId: 'a', role: 'chair' }, { userId: 'b', role: 'sponsor' },
      { userId: 'c', role: 'member' }, { userId: 'd', role: 'project_manager' },
      { userId: 'e', role: 'secretary' },
      { userId: 'f', role: 'member', delegateFor: 'nobody' }] });
    expect(bad.formed).toBe(false);
    const recused = assessSteeringDecision({ committeeFormed: true, liveVotesVerified: true,
      presentVoting: 3, quorumNeeded: 2, gateDecisionId: 'gate-1',
      quorumMetOnEngine: true, decision: 'go', reason: 'ready',
      presentMemberIds: ['a', 'b'], delegateForIds: ['c'],
      conflictedMemberIds: ['b', 'c'] }) as Record<string, unknown>;
    expect(recused.effectivePresent).toBe(1);
    expect(recused.recorded).toBe(false);
    const store = fakeStore();
    const viaDispatch = await runPlc22(store as never, ctx, 'steering-committee', {
      project: 'P1', cadenceDays: 30,
      members: ['a:chair', 'b:executive', 'c:member', 'd:project_manager',
        'e:secretary', 'f:member:delegateFor=c'].join('\n') },
      settings) as Record<string, unknown>;
    expect(viaDispatch.formed).toBe(true);
    expect(viaDispatch.initiationItem).toBe('INIT-06');
  });

  it('roles: executive, engineer, admin and user; admin has no approval bypass', () => {
    expect(assessInitiationRoleAction({ role: 'executive', action: 'approve_frozen' }).decision).toBe('allowed');
    expect(assessInitiationRoleAction({ role: 'engineer', action: 'edit_initiation' }).decision).toBe('allowed');
    expect(assessInitiationRoleAction({ role: 'engineer', action: 'approve_frozen' }).decision).toBe('refused_by_matrix');
    expect(assessInitiationRoleAction({ role: 'admin', action: 'administer_settings' }).decision).toBe('allowed');
    expect(assessInitiationRoleAction({ role: 'admin', action: 'approve_frozen' }).decision)
      .toBe('refused_admin_no_approval_bypass');
    expect(assessInitiationRoleAction({ role: 'user', action: 'view' }).decision).toBe('allowed');
    expect(assessInitiationRoleAction({ role: 'user', action: 'activate' }).decision).toBe('refused_by_matrix');
  });

  it('INIT-08 context links acceptance/handover/closure/benefits with blockers', () => {
    const c = buildInitiationContext({ state: 'closed', mandatoryOpen: 0,
      acceptanceRecordId: 'acc-1', handoverRecordId: 'ho-1',
      closureRecordId: 'cl-1', benefitReviewId: 'ben-1',
      benefitOwner: 'sponsor-1', benefitReviewDate: '2027-03-01' }) as
      { initiationItem: string; blockers: string[];
        links: Array<Record<string, unknown>>;
        dashboardCard: Record<string, unknown> };
    expect(c.initiationItem).toBe('INIT-08');
    expect(c.blockers).toEqual([]);
    expect(c.links.every((l) => l.linked)).toBe(true);
    expect(c.dashboardCard.benefitReviewLinked).toBe(true);
    const blocked = buildInitiationContext({ state: 'benefits' }) as
      { blockers: string[] };
    expect(blocked.blockers.join(' ')).toMatch(/acceptance/);
    expect(blocked.blockers.join(' ')).toMatch(/benefits follow-up/);
  });

  it('AI draft review is per server-derived user permission, not a body claim', async () => {
    const store = fakeStore();
    const body = { project: 'P1', proposedValues: 'size=large',
      place: 'initiation-card', attributes: 'riskLevel',
      relations: 'portfolio north', diff: 'size medium -> large',
      sources: 'demand req-1', requestedAction: 'propose_draft',
      reviewer: 'someone-else', reviewerPermitted: false,
      reviewDecision: 'approve' };
    const approved = await runPlc22(store as never, ctx, 'ai-initiation-draft',
      body, settings) as Record<string, unknown>;
    expect(approved.decision).toBe('draft_approved_by_human');
    expect(approved.serverDerivedReviewer).toBe('user-1');
    expect(approved.applied).toBe(false);
    const noGrantCtx = { auth: {}, scope: { user_id: 'user-2', roles: [],
      regions: null, is_admin: false }, grants: [] } as never;
    const refused = await runPlc22(store as never, noGrantCtx,
      'ai-initiation-draft', body, settings) as Record<string, unknown>;
    expect(refused.decision).toBe('draft_proposal_incomplete');
    expect(String((refused.problems as string[]).join(' ')))
      .toMatch(/permitted human reviewer/);
  });
});
