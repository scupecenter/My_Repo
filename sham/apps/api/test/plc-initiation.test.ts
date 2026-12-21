import { describe, expect, it } from 'vitest';
import { INITIATION_DEFAULTS, applyAiDraftChanges, completeInitiationPolicy,
  initiationSettings,
  mergeInitiationLayers, roleCatalogue, steeringDecision, validateAiDraft,
  validateInitiationPackage, validateInitiationPolicy } from '../src/pmo-path/plc-creation22/initiation';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const assignment = (userId: string, roleCode: string, extra: Record<string, unknown> = {}) =>
  ({ userId, roleCode, scopeKind: 'project', actions: undefined, ...extra });
function completePayload() {
  return {
    identity: { code: 'INIT-P1', nameEn: 'Initiation project', nameAr: 'مشروع تأسيس',
      type: 'delivery', size: 'large', risk: 'high', externalDelivery: true },
    mandate: { source: 'Business mandate 1', appointedExecutiveId: u(1),
      projectTolerances: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10 } },
    businessCase: { problem: 'Coverage gap', options: ['build', 'buy'], benefits: ['coverage'],
      costs: ['capex'], risks: ['permit'], assumptions: ['power'], ownerId: u(1) },
    charter: { purpose: 'Deliver coverage', scopeIn: ['sites'], scopeOut: ['retail'],
      deliverables: ['on-air sites'], signedBySponsorId: u(1), delegatedPmId: u(2) },
    governance: { pmoMode: 'controlling', steeringRequired: true },
    assignments: [
      assignment(u(1), 'executive_sponsor', { isPrimary: true, deputyUserId: u(3) }),
      assignment(u(3), 'sponsor'), assignment(u(2), 'project_manager', { isPrimary: true }),
      assignment(u(4), 'pmo'), assignment(u(5), 'senior_user'), assignment(u(6), 'senior_supplier'),
      assignment(u(7), 'quality'), assignment(u(8), 'finance'), assignment(u(9), 'acceptance'),
      assignment(u(10), 'operations'), assignment(u(11), 'contractor'), assignment(u(12), 'assurance'),
      assignment(u(13), 'engineer'), assignment(u(14), 'team_member'),
      assignment(u(1), 'steering_chair'), assignment(u(5), 'steering_member'),
      assignment(u(17), 'steering_secretary'), assignment(u(18), 'observer'),
    ],
    steering: { required: true, chairUserId: u(1), secretaryUserId: u(17), quorumPercent: 50, members: [
      { userId: u(1), interest: 'executive', deputyUserId: u(3), voting: true, veto: true,
        delegation: { kinds: ['initiation_package', 'steering'], validTo: '2099-01-01T00:00:00.000Z' } },
      { userId: u(5), interest: 'senior_user', deputyUserId: u(10), voting: true,
        delegation: { kinds: ['steering'], validTo: '2099-01-01T00:00:00.000Z' } },
      { userId: u(6), interest: 'senior_supplier', deputyUserId: u(11), voting: true,
        delegation: { validTo: '2099-01-01T00:00:00.000Z' } },
      { userId: u(8), interest: 'finance', voting: true },
    ] },
    tolerances: { project: { costPct: 10, scheduleDays: 30, benefitShortfallPct: 10 },
      stage: { costPct: 5, scheduleDays: 14, benefitShortfallPct: 5 },
      workPackage: { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0 } },
    evidence: [{ kind: 'document', ref: 'doc:mandate-1', ownerId: u(1), version: '1' }],
    trace: ['requirement', 'acceptance', 'gate', 'closure', 'benefit']
      .map((kind) => ({ kind, ref: `${kind}:1`, ownerId: u(2) })),
  };
}

describe('project initiation package and Steering Committee (INIT-01/07/08)', () => {
  it('one complete card validates with one primary Sponsor/Executive and formed interests', () => {
    const r = validateInitiationPackage(completePayload(), INITIATION_DEFAULTS);
    expect(r.deficiencies.filter((d) => d.severity === 'mandatory')).toEqual([]);
    expect(r.steering_required).toBe(true);
    expect(r.primary_sponsor_id).toBe(u(1));
    expect(r.project_manager_id).toBe(u(2));
    expect(r.fingerprint).toHaveLength(64);
  });
  it('missing Sponsor, duplicate primary, missing deputy and PM=Sponsor are explicit deficiencies', () => {
    const p: any = completePayload();
    p.assignments.push(assignment(u(15), 'executive_sponsor', { isPrimary: true }));
    p.assignments = p.assignments.map((a: any) => a.roleCode === 'project_manager' ? { ...a, userId: u(1) } : a);
    const codes = validateInitiationPackage(p, INITIATION_DEFAULTS).deficiencies.map((d) => d.code);
    expect(codes).toContain('primary_sponsor_not_one');
    expect(codes).toContain('pm_is_sponsor');
  });
  it('Steering Committee requires Executive, Senior User and Senior Supplier interests', () => {
    const p: any = completePayload();
    p.steering.members = p.steering.members.filter((m: any) => m.interest !== 'senior_supplier');
    const r = validateInitiationPackage(p, INITIATION_DEFAULTS);
    expect(r.deficiencies.some((d) => d.code === 'steering_interest_missing' && d.field === 'senior_supplier')).toBe(true);
  });
  it('quorum excludes conflicted members, deputy votes once, veto and silence never approve', () => {
    const members = completePayload().steering.members;
    const conflicted = members.map((m: any) => m.interest === 'finance' ? { ...m, conflictDeclared: true } : m);
    const r: any = steeringDecision({ members: conflicted, votes: [
      { userId: u(3), onBehalfOfUserId: u(1), vote: 'approve', kind: 'steering' },
      { userId: u(5), vote: 'approve' },
      { userId: u(8), vote: 'approve' },
      { userId: u(5), vote: 'approve' },
    ] }, INITIATION_DEFAULTS);
    expect(r.decision).toBe('approved');
    expect(r.quorum_base).toBe(3);
    expect(r.refused.map((x: any) => x.reason)).toEqual(expect.arrayContaining(['conflict_recused', 'duplicate_vote']));
    expect((steeringDecision({ members, votes: [] }, INITIATION_DEFAULTS) as any).decision).toBe('no_quorum');
    expect((steeringDecision({ members, votes: [
      { userId: u(1), vote: 'veto' }, { userId: u(5), vote: 'approve' }, { userId: u(6), vote: 'approve' },
    ] }, INITIATION_DEFAULTS) as any).decision).toBe('vetoed');
  });
  it('PMO Controlling is default; Directive without explicit Admin activation falls back', () => {
    expect(initiationSettings({}).pmoMode).toBe('controlling');
    expect(initiationSettings({ initiation: { pmoMode: 'directive' } }).pmoMode).toBe('controlling');
    expect(initiationSettings({ initiation: { pmoMode: 'directive', directiveAdminActivated: true } }).pmoMode).toBe('directive');
    const p: any = completePayload(); p.governance.pmoMode = 'directive';
    expect(validateInitiationPackage(p, INITIATION_DEFAULTS).deficiencies.map((d) => d.code))
      .toContain('directive_not_admin_activated');
  });
  it('roles are addable by settings and assignment actions/scopes cannot exceed the role', () => {
    const settings = { initiation: { customRoles: [{ code: 'permit_lead', label_en: 'Permit lead',
      label_ar: 'مسؤول التصاريح', actions: ['read', 'review'], scopes: ['project', 'stage'] }] } };
    expect(roleCatalogue(initiationSettings(settings)).some((r) => r.code === 'permit_lead')).toBe(true);
    const p: any = completePayload();
    p.assignments.push({ userId: u(16), roleCode: 'permit_lead', scopeKind: 'project', actions: ['approve'] });
    expect(validateInitiationPackage(p, settings).deficiencies.map((d) => d.code)).toContain('role_action_outside');
  });
  it('stage and work-package tolerances cannot widen project tolerance', () => {
    const p: any = completePayload(); p.tolerances.stage.costPct = 20;
    expect(validateInitiationPackage(p, INITIATION_DEFAULTS).deficiencies.map((d) => d.code))
      .toContain('stage_tolerance_wider');
  });
  it('AI/Ask is Draft only with source, confidence and Diff; approval/evidence paths are refused', () => {
    const ok: any = validateAiDraft({ changes: [{ path: 'charter.purpose', before: 'a', after: 'b',
      source: 'mandate:1', confidence: 0.8, rationale: 'align with mandate' }] }, INITIATION_DEFAULTS);
    expect(ok.ok).toBe(true);
    expect(ok.can_approve).toBe(false); expect(ok.can_send).toBe(false);
    expect(ok.can_activate).toBe(false); expect(ok.can_change_evidence).toBe(false);
    const bad: any = validateAiDraft({ changes: [{ path: 'evidence.verified', after: true }] }, INITIATION_DEFAULTS);
    expect(bad.ok).toBe(false);
    expect(bad.problems).toEqual(expect.arrayContaining([
      'change_0_forbidden_path', 'change_0_source_missing', 'change_0_confidence_missing']));
  });
  it('committee by policy, secretary, limited delegation, PMO/Admin never vote or approve', () => {
    const small: any = completePayload();
    small.identity = { ...small.identity, size: 'small', risk: 'low', type: 'delivery' };
    small.governance.steeringRequired = false; small.steering = { members: [] };
    expect(validateInitiationPackage(small, INITIATION_DEFAULTS).steering_required).toBe(false);
    const noSecretary: any = completePayload();
    delete noSecretary.steering.secretaryUserId;
    noSecretary.assignments = noSecretary.assignments.filter((a: any) => a.roleCode !== 'steering_secretary');
    expect(validateInitiationPackage(noSecretary, INITIATION_DEFAULTS).deficiencies.map((d) => d.code))
      .toContain('steering_secretary_missing');
    const unlimited: any = completePayload();
    unlimited.steering.members[0].delegation = {};
    expect(validateInitiationPackage(unlimited, INITIATION_DEFAULTS).deficiencies.map((d) => d.code))
      .toContain('steering_delegation_unlimited');
    const roles = new Map(roleCatalogue(initiationSettings({})).map((r) => [r.code, r]));
    for (const code of ['pmo', 'admin', 'steering_secretary', 'observer', 'engineer']) {
      expect(roles.get(code)!.actions).not.toContain('vote');
      expect(roles.get(code)!.actions).not.toContain('approve');
    }
    expect(roles.get('pmo')!.scopes).toContain('portfolio');
  });
  it('stored policy governs: payload quorum/majority/veto cannot override settings', () => {
    const p: any = completePayload();
    p.steering.quorumPercent = 10;
    p.steering.majorityRule = 'simple_majority_of_quorum_base';
    p.steering.members[1].veto = true; // senior_user flag, policy veto is executive only
    const codes = validateInitiationPackage(p, INITIATION_DEFAULTS).deficiencies.map((d) => d.code);
    expect(codes).toContain('steering_quorum_policy_mismatch');
    expect(codes).toContain('steering_majority_policy_mismatch');
    expect(codes).toContain('steering_veto_not_authorized');
    expect(validateInitiationPolicy({ initiation: { quorumPercent: 0 } })).not.toEqual([]);
    expect(validateInitiationPolicy({ initiation: { majorityRule: 'coin_flip' } })).not.toEqual([]);
  });
  it('lower settings layers tighten only and the user layer never carries governance', () => {
    const merged: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: { quorumPercent: 60,
        steeringRequiredFor: { sizes: ['large'], risks: ['high'], types: [] },
        vetoInterests: ['executive'], deputyMayVote: false } } },
      { scope: 'project', value: { initiation: { quorumPercent: 10,
        steeringRequiredFor: { sizes: [], risks: [], types: [] },
        vetoInterests: [], deputyMayVote: true } } },
      { scope: 'user', value: { initiation: { quorumPercent: 1,
        steeringRequiredFor: { sizes: [], risks: [], types: [] } } } },
    ]);
    expect(merged.quorumPercent).toBe(60);
    expect(merged.steeringRequiredFor.sizes).toContain('large');
    expect(merged.steeringRequiredFor.risks).toContain('high');
    expect(merged.vetoInterests).toContain('executive');
    expect(merged.deputyMayVote).toBe(false);
  });
  it('role layer carries no governance and cadence/authority/enabled/PMO/AI tighten only', () => {
    const merged: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: { enabled: true, pmoMode: 'strategic',
        meetingCadence: 'monthly_and_exception',
        authorityLimits: { costPct: 5, scheduleDays: 14, scopeChange: 'board',
          qualityWaiver: 'board', benefitShortfallPct: 5 },
        ai: { enabled: true, requireSources: true, surfaces: ['steering_committee', 'gate'],
          forbidden: ['approve'] } } } },
      { scope: 'tenant', value: { initiation: { enabled: true, pmoMode: 'supportive',
        meetingCadence: 'exception_only',
        authorityLimits: { costPct: 50, scheduleDays: 90, scopeChange: 'project_manager',
          qualityWaiver: 'pmo', benefitShortfallPct: 40 },
        ai: { enabled: true, requireSources: false,
          surfaces: ['steering_committee', 'gate', 'closure'], forbidden: [] } } } },
      { scope: 'project', value: { initiation: { pmoMode: 'directive',
        meetingCadence: 'quarterly' } } },
      { scope: 'role', value: { initiation: { enabled: false, pmoMode: 'supportive',
        meetingCadence: 'exception_only', quorumPercent: 1,
        authorityLimits: { costPct: 99 }, ai: { enabled: true, surfaces: ['closure'] } } } },
      { scope: 'user', value: { initiation: { quorumPercent: 1 } } },
    ]);
    // Lower layers relax nothing the global layer set.
    expect(merged.enabled).toBe(true);
    expect(merged.pmoMode).toBe('strategic'); // unactivated directive cannot weaken it
    expect(merged.meetingCadence).toBe('monthly_and_exception');
    expect(merged.authorityLimits).toEqual({ costPct: 5, scheduleDays: 14,
      scopeChange: 'board', qualityWaiver: 'board', benefitShortfallPct: 5 });
    expect(merged.ai.enabled).toBe(true);
    expect(merged.ai.requireSources).toBe(true);
    expect(merged.ai.surfaces).toEqual(['steering_committee', 'gate']);
    expect(merged.ai.forbidden).toContain('approve');
    expect(merged.quorumPercent).toBe(50);
    // Tightening below still works, and switching off below stays off.
    const tightened: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: { enabled: false, pmoMode: 'controlling',
        meetingCadence: 'monthly',
        authorityLimits: { costPct: 5, scopeChange: 'sponsor' },
        ai: { enabled: false, surfaces: ['gate'] } } } },
      { scope: 'project', value: { initiation: { enabled: true, pmoMode: 'strategic',
        meetingCadence: 'weekly',
        authorityLimits: { costPct: 2, scopeChange: 'board' },
        ai: { enabled: true, surfaces: [] } } } },
    ]);
    expect(tightened.enabled).toBe(false);
    expect(tightened.pmoMode).toBe('strategic');
    expect(tightened.meetingCadence).toBe('weekly');
    expect(tightened.authorityLimits.costPct).toBe(2);
    expect(tightened.authorityLimits.scopeChange).toBe('board');
    expect(tightened.ai.enabled).toBe(false);
    expect(tightened.ai.surfaces).toEqual([]);
    expect(validateInitiationPolicy({ initiation: { pmoMode: 'coin_flip' } })).not.toEqual([]);
    expect(validateInitiationPolicy({ initiation: {
      authorityLimits: { scopeChange: 'anyone' } } })).not.toEqual([]);
  });
  it('PMO/Admin/secretary seats never vote and majority rule is honoured', () => {
    const p: any = completePayload();
    p.assignments.push(assignment(u(4), 'steering_member'));
    p.steering.members.push({ userId: u(4), interest: 'member', voting: true });
    p.steering.members.push({ userId: u(17), interest: 'member', voting: true });
    const codes = validateInitiationPackage(p, INITIATION_DEFAULTS).deficiencies.map((d) => d.code);
    expect(codes).toContain('steering_non_voting_role_seated_voting');
    const members = completePayload().steering.members;
    const assignments = completePayload().assignments;
    const twoThirds: any = steeringDecision({ members, assignments, votes: [
      { userId: u(1), vote: 'approve' }, { userId: u(5), vote: 'approve' },
      { userId: u(6), vote: 'reject' }, { userId: u(8), vote: 'reject' },
    ] }, { initiation: { ...INITIATION_DEFAULTS, majorityRule: 'two_thirds_of_quorum_base' } });
    expect(twoThirds.decision).toBe('tied_no_decision');
    const deputyOff: any = steeringDecision({ members, assignments, votes: [
      { userId: u(3), onBehalfOfUserId: u(1), vote: 'approve', kind: 'steering' },
    ] }, { initiation: { ...INITIATION_DEFAULTS, deputyMayVote: false } });
    expect(deputyOff.refused.map((x: any) => x.reason)).toContain('deputy_voting_disabled_by_policy');
    const vetoFlag: any = steeringDecision({ members, assignments, votes: [
      { userId: u(5), vote: 'veto' }, { userId: u(1), vote: 'approve' },
      { userId: u(6), vote: 'approve' },
    ] }, INITIATION_DEFAULTS);
    expect(vetoFlag.refused.map((x: any) => x.reason)).toContain('veto_not_authorized_for_interest');
    expect(vetoFlag.decision).toBe('approved');
  });
  it('AI Draft partial application changes only its own selected paths', () => {
    const base = { charter: { purpose: 'a', scopeIn: ['x'] }, identity: { code: 'P1' } };
    const next: any = applyAiDraftChanges(base, [
      { path: 'charter.purpose', after: 'b' },
      { path: 'identity.code', after: 'HACK' },
      { path: 'evidence.verified', after: true },
    ], ['charter.purpose']);
    expect(next.charter.purpose).toBe('b');
    expect(next.identity.code).toBe('P1');
    expect(next.evidence).toBeUndefined();
  });

  it('partial layers deep-complete and tighten only: authority, tolerances, AI, required-for', () => {
    // Audit example: a partial global authority document keeps its
    // costPct cap when a partial tenant document names only scheduleDays,
    // and scheduleDays completes from the base/default cap, never 100.
    const authority: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: { authorityLimits: { costPct: 2 } } } },
      { scope: 'tenant', value: { initiation: { authorityLimits: { scheduleDays: 100 } } } },
    ]);
    expect(authority.authorityLimits).toEqual({ costPct: 2, scheduleDays: 14,
      scopeChange: 'board', qualityWaiver: 'board', benefitShortfallPct: 5 });
    // Tolerances: every level/metric of the base survives a partial
    // overlay; each named metric is min(base, overlay).
    const tolerances: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: {
        tolerances: { project: { costPct: 3 } } } } },
      { scope: 'tenant', value: { initiation: {
        tolerances: { stage: { costPct: 1, scheduleDays: 99, riskExposure: 'critical' } } } } },
    ]);
    expect(tolerances.tolerances.project).toEqual(
      { costPct: 3, scheduleDays: 30, benefitShortfallPct: 10, riskExposure: 'high' });
    expect(tolerances.tolerances.stage).toEqual(
      { costPct: 1, scheduleDays: 14, benefitShortfallPct: 5, riskExposure: 'medium' });
    expect(tolerances.tolerances.workPackage).toEqual(
      { costPct: 2, scheduleDays: 5, benefitShortfallPct: 0, riskExposure: 'low' });
    // AI: a partial base ai document completes its safeguards from
    // defaults; they are never written back false. Surfaces intersect,
    // forbidden unions.
    const ai: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: { ai: { enabled: true } } } },
      { scope: 'tenant', value: { initiation: { ai: {
        surfaces: ['gate', 'not_a_surface'], forbidden: ['vote'] } } } },
    ]);
    expect(ai.ai.requireSources).toBe(true);
    expect(ai.ai.requireConfidence).toBe(true);
    expect(ai.ai.partialDiff).toBe(true);
    expect(ai.ai.undoBeforeApproval).toBe(true);
    expect(ai.ai.draftOnly).toBe(true);
    expect(ai.ai.surfaces).toEqual(['gate']);
    expect(ai.ai.forbidden).toEqual(expect.arrayContaining(['approve', 'vote']));
    // Required-for: a partial overlay unions one dimension and keeps
    // every other base dimension.
    const requiredFor: any = mergeInitiationLayers([
      { scope: 'global', value: { initiation: {
        steeringRequiredFor: { sizes: ['large'] } } } },
      { scope: 'project', value: { initiation: {
        steeringRequiredFor: { risks: ['critical'] } } } },
    ]);
    expect(requiredFor.steeringRequiredFor.sizes).toEqual(['large']);
    expect(requiredFor.steeringRequiredFor.risks).toEqual(
      expect.arrayContaining(['high', 'critical']));
    expect(requiredFor.steeringRequiredFor.types).toEqual(
      expect.arrayContaining(['strategic', 'program']));
    // Reading a partial stored document deep-completes it the same way,
    // and malformed nested values are refused on save validation.
    const read: any = initiationSettings({ initiation: {
      tolerances: { stage: { costPct: 1 } }, ai: { enabled: false } } });
    expect(read.tolerances.stage.scheduleDays).toBe(14);
    expect(read.tolerances.project.costPct).toBe(10);
    expect(read.ai.requireSources).toBe(true);
    expect(completeInitiationPolicy({ authorityLimits: { costPct: 2 } })
      .authorityLimits).toMatchObject({ costPct: 2, scheduleDays: 14 });
    expect(validateInitiationPolicy({ initiation: {
      tolerances: { stage: { costPct: 'wide' } } } })).not.toEqual([]);
    expect(validateInitiationPolicy({ initiation: {
      ai: { requireSources: 'yes' } } })).not.toEqual([]);
    expect(validateInitiationPolicy({ initiation: {
      tolerances: { stage: { costPct: 1 } }, ai: { enabled: true } } })).toEqual([]);
    // The local steering count is a labelled preview; the verdict source
    // is the quorum engine evaluation, never this calculation.
    const preview: any = steeringDecision(
      { members: completePayload().steering.members, votes: [] }, INITIATION_DEFAULTS);
    expect(preview.preview_only).toBe(true);
    expect(preview.verdict_source).toBe('approval_quorum_evaluate');
  });
});
