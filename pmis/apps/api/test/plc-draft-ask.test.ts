import { describe, expect, it } from 'vitest';
import { INITIATION_ASK_FORBIDDEN, INITIATION_TOPICS, INITIATION_TOPIC_DEFS, PLC_ASK_DEFAULTS, PLC_ASK_FORBIDDEN, initiationAskSettings, initiationProposalProblems, initiationReviewDecision, plcApplyPlan, plcAskSettings, plcAskSurface, plcContextProblems, plcInputProblems, plcProposalProblems, plcScopeAllowed, type InitiationProposal } from '../src/ask/plc-draft-ask.rules';

const ctx = { project_id: 'p1', project_state: 'draft', project_type: 'telecom', plc_version_id: 'v1', base_hash: 'h1', stage_id: 's1', wbs_id: 'w1', wbs_stage_id: 's1', draft_revision: 3 };
const proposal = { id: 'a', kind: 'milestone' as const, target_field: 'milestones', before: null, after: { name: 'M' }, reason: 'gap', sources: [{ kind: 'internal' as const, ref: 'rec:1' }], confidence: 0.8, base_hash: 'h1', draft_revision: 3, expires_at: '2999-01-01T00:00:00Z', warnings: [] };

describe('PLC-106..116 Ask during draft creation (off by default)', () => {
  it('defaults off; surface placement per PLC-106/107', () => {
    expect(plcAskSettings(undefined)).toEqual(PLC_ASK_DEFAULTS);
    expect(plcAskSurface(PLC_ASK_DEFAULTS, 'wide_web').visible).toBe(false);
    const on = plcAskSettings({ enabled: true, show_entry: true, excluded_surfaces: ['field'] });
    expect(plcAskSurface(on, 'wide_web')).toEqual({ visible: true, entry: 'header_fixed', panel: 'contextual_side' });
    expect(plcAskSurface(on, 'mobile').panel).toBe('bottom');
    expect(plcAskSurface(on, 'field').visible).toBe(false);
  });
  it('context gaps and WBS/stage mismatch refuse (PLC-108)', () => {
    expect(plcContextProblems(ctx)).toEqual([]);
    expect(plcContextProblems({ ...ctx, base_hash: '' })).toContain('missing:base_hash');
    expect(plcContextProblems({ ...ctx, wbs_stage_id: 's2' })).toContain('wbs_stage_mismatch');
  });
  it('proposal needs sources/freshness/expiry (PLC-109/110); embedded instruction untrusted (PLC-111)', () => {
    expect(plcProposalProblems(proposal, new Date())).toEqual([]);
    expect(plcProposalProblems({ ...proposal, sources: [] }, new Date())).toContain('source_required');
    expect(plcInputProblems({ mode: 'document', extraction: { location: 'p2', confidence: 0.9 }, embedded_instruction: true })).toContain('embedded_instruction_untrusted');
    expect(plcInputProblems({ mode: 'voice', edited_before_send: false })).toContain('must_be_editable_before_send');
  });
  it('scope: membership, tenant, sensitive fields, revocation (PLC-114/115)', () => {
    const scope = { tenant_id: 't', project_id: 'p1', plc_version_id: 'v1', wbs_id: 'w1', sensitive_fields: ['budget'] };
    const user = { tenant_id: 't', member: true, project_ids: ['p1'], plc_version_ids: ['v1'], wbs_ids: ['w1'], sensitive_fields: ['budget'] };
    expect(plcScopeAllowed(scope, user)).toBe(true);
    expect(plcScopeAllowed(scope, { ...user, revoked: true })).toBe(false);
    expect(plcScopeAllowed(scope, { ...user, sensitive_fields: [] })).toBe(false);
  });
  it('partial accept applies accepted only; version change or revoked permission = zero writes (PLC-112/113)', () => {
    const cfg = plcAskSettings({ enabled: true, capabilities: { edit_draft: true } });
    const base = { cfg, proposals: [proposal, { ...proposal, id: 'b' }], ctx, now: new Date(), actor_permissions: ['plc.draft.edit'], acknowledged: true, dependency_ok: { a: true, b: true } };
    expect(plcApplyPlan({ ...base, decisions: [{ proposal_id: 'a', decision: 'accept' }, { proposal_id: 'b', decision: 'reject' }] }).apply).toEqual(['a']);
    const stale = plcApplyPlan({ ...base, ctx: { ...ctx, draft_revision: 4 }, decisions: [{ proposal_id: 'a', decision: 'accept' }] });
    expect(stale.ok).toBe(false); expect(stale.apply).toEqual([]);
    expect(plcApplyPlan({ ...base, actor_permissions: [], decisions: [{ proposal_id: 'a', decision: 'accept' }] }).apply).toEqual([]);
  });
  it('forbidden actions have no door (PLC-116)', () => {
    for (const a of ['submit', 'approve', 'activate', 'publish', 'lock_baseline', 'external_write']) expect(PLC_ASK_FORBIDDEN).toContain(a);
  });
});

describe('project-initiation assistant (inside the one Ask, off by default)', () => {
  const cfg = initiationAskSettings({ enabled: true, topics_enabled: [...INITIATION_TOPICS] });
  const proposal: InitiationProposal = {
    id: 'p1', topic: 'business_case', place: { owner_module: 'pmo.business_case' },
    attributes: { justification: 'j', benefit: 100, cost: 40 },
    relations: [{ kind: 'project', ref: 'proj:1' }], owner_ref: 'user:pm',
    dates: { start: '2027-01-01', due: '2027-03-01' }, dependencies: [],
    evidence: [{ ref: 'doc:feasibility', kind: 'document' }],
    claims: [{ text: 'copied', origin: 'copied', source_ref: 'doc:1' }, { text: 'guess', origin: 'inferred' }],
    diff: [{ field: 'benefit', from: null, to: 100, source: 'doc:1', confidence: 0.8 }],
    sources: [{ kind: 'internal', ref: 'doc:1' }], confidence: 0.8, base_hash: 'h1',
    expires_at: '2999-01-01T00:00:00Z', idempotency_key: 'k1', status: 'draft', created_by: 'user:creator',
  };
  const actor = { actor_roles: ['pmo'], actor_permissions: ['dashboard.create', 'dashboard.edit', 'dashboard.approve'] };
  it('defaults off; all initiation topics have an owner and required attributes', () => {
    expect(initiationAskSettings(null).enabled).toBe(false);
    expect(INITIATION_TOPICS).toEqual(['business_case', 'document', 'plan', 'task', 'milestone',
      'workflow', 'wbs', 'sequence', 'risk', 'resource', 'quality', 'communications',
      'finance', 'contracts', 'stakeholder', 'steering_committee']);
    for (const d of INITIATION_TOPIC_DEFS) {
      expect(d.owner_module && d.title_en && d.title_ar).toBeTruthy();
      expect(d.required_attributes.length).toBeGreaterThan(0);
    }
    expect(initiationProposalProblems(initiationAskSettings(null), proposal, new Date()))
      .toContain('initiation_assistant_disabled');
  });
  it('proposal names wrong place, missing attributes/evidence and unsourced copied claims', () => {
    expect(initiationProposalProblems(cfg, proposal, new Date())).toEqual([]);
    const bad = initiationProposalProblems(cfg, { ...proposal,
      place: { owner_module: 'tasks' }, attributes: {}, evidence: [],
      claims: [{ text: 'x', origin: 'copied' }] }, new Date());
    expect(bad).toEqual(expect.arrayContaining(['wrong_place_owner_module',
      'attribute_required:justification', 'evidence_required', 'copied_claim_source_required']));
  });
  it('draft -> review -> approve: official entry only on approval, via the record owner', () => {
    expect(initiationReviewDecision({ cfg, proposal, action: 'propose', ...actor, now: new Date() }).next_status).toBe('draft');
    expect(initiationReviewDecision({ cfg, proposal, action: 'approve', ...actor, now: new Date() }).problems)
      .toContain('approve_requires_review');
    const approved = initiationReviewDecision({ cfg, proposal: { ...proposal, status: 'in_review' },
      action: 'approve', ...actor, now: new Date() });
    expect(approved.ok).toBe(true);
    expect(approved.official_entry).toEqual({ via: 'record_owner', owner_module: 'pmo.business_case', proposal_id: 'p1' });
    expect(approved.audit_event?.action).toBe('initiation_approve');
    const dup = initiationReviewDecision({ cfg, proposal: { ...proposal, status: 'in_review' },
      action: 'approve', ...actor, seen_idempotency_keys: ['k1'], now: new Date() });
    expect(dup.duplicate).toBe(true);
    expect(dup.official_entry).toBeNull();
  });
  it('matrix, reject and undo-before-approval; forbidden actions have no door', () => {
    const noGrant = initiationReviewDecision({ cfg, proposal: { ...proposal, status: 'in_review' },
      action: 'approve', actor_roles: ['pmo'], actor_permissions: [], now: new Date() });
    expect(noGrant.ok).toBe(false);
    expect(noGrant.problems).toContain('permission_required:dashboard.approve');
    const wrongRole = initiationReviewDecision({ cfg, proposal: { ...proposal, status: 'in_review' },
      action: 'approve', actor_roles: ['cw'], actor_permissions: ['dashboard.approve'], now: new Date() });
    expect(wrongRole.problems).toContain('role_not_authorised');
    expect(initiationReviewDecision({ cfg, proposal, action: 'reject', ...actor, now: new Date() }).next_status).toBe('rejected');
    expect(initiationReviewDecision({ cfg, proposal, action: 'undo', ...actor, now: new Date() }).next_status).toBe('undone');
    expect(initiationReviewDecision({ cfg, proposal: { ...proposal, status: 'approved' },
      action: 'undo', ...actor, now: new Date() }).problems).toContain('undo_after_approval_forbidden');
    const selfApprove = initiationReviewDecision({ cfg,
      proposal: { ...proposal, status: 'in_review', created_by: 'user:pm' },
      action: 'approve', ...actor, actor_id: 'user:pm', now: new Date() });
    expect(selfApprove.problems).toContain('creator_cannot_approve_own_draft');
    for (const a of ['commit', 'send', 'activate', 'change_evidence']) expect(INITIATION_ASK_FORBIDDEN).toContain(a);
  });
});
