/** PLC Ask draft contract (carrier #3799): PLC-075/091/093. Pure. */
import { describe, expect, it } from 'vitest';
import {
  buildPlcAskProposal,
  plcAskApplyDecision, buildPmiReportAskContext,
  ASK_SUPPORT_SURFACES, resolveAskPlacement, buildFullySupportingDraft,
  fullySupportingApproveDecision, PROJECT_ROLES, projectRoleProblems, governanceAuthority,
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

describe('INIT-AI Fully Supporting Ask (decision 317)', () => {
  const cfg = { show: true, position: 'floating_restricted' as const, size: 'wide' as const,
    shortcut: 'mod+k', excluded_surfaces: ['finance' as const] };
  const requester = { id: 'u1', member: true,
    permissions: ['ask.read', 'ask.propose_draft'],
    scope_refs: ['project:P1', 'wbs:1.2', 'task:T9'] };
  const draftInput = {
    surface: 'tasks' as const, requester, context_ref: 'project:P1',
    draft: { kind: 'task', place_ref: 'wbs:1.2',
      values: { title: 'Survey site' }, attributes: { priority: 'high' },
      relations: [{ type: 'depends_on', target_ref: 'task:T9' }],
      owner_id: 'u2', starts_at: '2026-12-15', due_at: '2026-12-20',
      dependencies: ['task:T9'],
      sources: { title: 'request:1', priority: 'risk:R1' },
      diff: [{ field: 'title', from: null, to: 'Survey site', source: 'request:1' }] },
  };

  it('covers every suitable surface; Settings explains only; never blocks work', () => {
    expect(ASK_SUPPORT_SURFACES).toEqual(expect.arrayContaining([
      'initiation', 'projects', 'tasks', 'milestones', 'workflow', 'wbs',
      'sequence', 'risks', 'resources', 'quality', 'finance', 'contracts',
      'documents', 'reports', 'tables', 'dashboard', 'pmo', 'connect',
      'mobile', 'settings',
    ]));
    expect(resolveAskPlacement(cfg, 'settings').mode).toBe('explain_only');
    expect(resolveAskPlacement(cfg, 'tables').entry).toBe('header_fixed');
    expect(resolveAskPlacement(cfg, 'mobile')).toMatchObject({ entry: 'navigation_restricted', panel: 'bottom', blocks_work: false });
    expect(resolveAskPlacement(cfg, 'finance').visible).toBe(false);
    expect(resolveAskPlacement({ ...cfg, show: false }, 'pmo').visible).toBe(false);
  });

  it('builds a sourced, diffed draft inside the requester scope only', () => {
    const d = buildFullySupportingDraft(draftInput);
    expect(d).toMatchObject({ mode: 'draft_only', official: false, place_ref: 'wbs:1.2', owner_id: 'u2' });
    expect(d.review.state).toBe('awaiting_review');
    expect(() => buildFullySupportingDraft({ ...draftInput, context_ref: 'project:OTHER' })).toThrow(/outside the requester scope/);
    expect(() => buildFullySupportingDraft({ ...draftInput, surface: 'settings' })).toThrow(/explains only/);
    expect(() => buildFullySupportingDraft({ ...draftInput,
      draft: { ...draftInput.draft, sources: { title: 'request:1' } } })).toThrow(/needs a source/);
    expect(() => buildFullySupportingDraft({ ...draftInput,
      draft: { ...draftInput.draft, due_at: '2026-12-01' } })).toThrow(/start must not be after/);
    expect(() => buildFullySupportingDraft({ ...draftInput, ai_action: { send: true } })).toThrow(/never sends/);
    expect(() => buildFullySupportingDraft({ ...draftInput, ai_action: { change_evidence: true } })).toThrow(/never changes evidence/);
  });

  it('approve belongs to an authorized human who is not the creator, never AI', () => {
    const d = buildFullySupportingDraft(draftInput);
    expect(fullySupportingApproveDecision({ draft: d,
      approver: { id: 'u3', member: true, permissions: ['ask.draft.approve'] } }))
      .toEqual({ decision: 'approved_for_owning_door', sends: false, activates: false });
    expect(() => fullySupportingApproveDecision({ draft: d,
      approver: { id: 'u1', member: true, permissions: ['ask.draft.approve'] } })).toThrow(/cannot approve their own/);
    expect(() => fullySupportingApproveDecision({ draft: d,
      approver: { id: 'ai', member: true, permissions: ['ask.draft.approve'], is_ai: true } })).toThrow(/AI never approves/);
    expect(() => fullySupportingApproveDecision({ draft: d,
      approver: { id: 'u4', member: true, permissions: [] } })).toThrow(/approve permission/);
  });
});

describe('role governance 318-320 on Ask drafts', () => {
  const full = PROJECT_ROLES.map((role) => ({ role, user_ids: [`u-${role}`],
    ...(role === 'executive_sponsor'
      ? { user_ids: ['s1', 's2'], lead_user_id: 's1', deputy_user_id: 's2' } : {}) }));
  it('complete role set passes; missing lead/deputy and double Board Executive fail', () => {
    expect(projectRoleProblems(full, {})).toEqual([]);
    expect(projectRoleProblems(full.filter((a) => a.role !== 'contractor'), {}))
      .toContain('role_unassigned:contractor');
    const badSponsor = full.map((a) => a.role === 'executive_sponsor'
      ? { role: a.role, user_ids: ['s1', 's2'] } : a);
    expect(projectRoleProblems(badSponsor, {})).toEqual(expect.arrayContaining([
      'sponsor_lead_required', 'sponsor_deputy_required']));
    const doubleBoard = full.map((a) => a.role === 'board_executive'
      ? { role: a.role, user_ids: ['b1', 'b2'] } : a);
    expect(projectRoleProblems(doubleBoard, {})).toContain('board_executive_must_be_single');
    expect(projectRoleProblems(full, { pmo_mode: 'directive' }))
      .toContain('pmo_directive_requires_admin_activation');
    expect(projectRoleProblems(full, { pmo_mode: 'directive', directive_activated_by_admin: true })).toEqual([]);
  });
  it('authority matrix: Board/Senior User/Senior Supplier/PM tolerance/PMO modes', () => {
    expect(governanceAuthority({ kind: 'business_case', actor_roles: ['pmo'] }).allowed).toBe(false);
    expect(governanceAuthority({ kind: 'business_case', actor_roles: ['board_executive'] }).allowed).toBe(true);
    expect(governanceAuthority({ kind: 'benefits_acceptance', actor_roles: ['pmo', 'pm'] }).allowed).toBe(false);
    expect(governanceAuthority({ kind: 'benefits_acceptance', actor_roles: ['senior_user'] }).allowed).toBe(true);
    expect(governanceAuthority({ kind: 'feasibility_resources_quality', actor_roles: ['senior_supplier'] }).allowed).toBe(true);
    expect(governanceAuthority({ kind: 'stage_delivery', actor_roles: ['pm'], within_stage_tolerance: true }).allowed).toBe(true);
    expect(governanceAuthority({ kind: 'stage_delivery', actor_roles: ['pm'], within_stage_tolerance: false }).allowed).toBe(false);
    expect(governanceAuthority({ kind: 'stage_delivery', actor_roles: ['pmo'], within_stage_tolerance: true }).allowed).toBe(false);
    expect(governanceAuthority({ kind: 'governance_oversight', actor_roles: ['pmo'] }).allowed).toBe(true);
    expect(governanceAuthority({ kind: 'directive_delivery', actor_roles: ['pmo'] }).allowed).toBe(false);
    expect(governanceAuthority({ kind: 'directive_delivery', actor_roles: ['pmo'],
      pmo_mode: 'directive', directive_activated_by_admin: true }).allowed).toBe(true);
  });
});
