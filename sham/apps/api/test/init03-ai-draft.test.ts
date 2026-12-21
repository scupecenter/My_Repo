/** INIT-03 + INIT-AI draft contract (carrier #3873). Pure. */
import { describe, expect, it } from 'vitest';
import {
  assessInit03AiDraft,
  assertInit03RoleAssignments,
  decideInit03AiDraft,
  init03AiDraftSettingsFromStored,
  type Init03DraftItem,
  type Init03RoleAssignment,
} from '../src/pmo-wbs/init03-ai-draft.rules';

const projectId = 'proj-1';
const assignments: Init03RoleAssignment[] = [
  { userId: 'admin', role: 'users_admin', projectId },
  { userId: 'exec', role: 'executive', projectId, isPrimary: true, deputyUserId: 'exec-dep' },
  { userId: 'exec', role: 'sponsor', projectId, isPrimary: true },
  { userId: 'sponsor2', role: 'sponsor', projectId, deputyUserId: 'exec' },
  { userId: 'su', role: 'senior_user', projectId },
  { userId: 'ss', role: 'senior_supplier', projectId },
  { userId: 'pmo', role: 'pmo', projectId },
  { userId: 'pm', role: 'project_manager', projectId, isPrimary: true },
  { userId: 'eng', role: 'engineer', projectId, stageCode: 'execution', workPackageId: 'wp-1' },
  { userId: 'qa', role: 'quality', projectId },
  { userId: 'chair', role: 'committee_chair', projectId, isPrimary: true },
];
const settings = init03AiDraftSettingsFromStored({ enabled: true });
const task: Init03DraftItem = {
  id: 't1', kind: 'task',
  placement: { projectId, stageCode: 'execution', wbsPackageId: 'wp-1' },
  values: { name: 'Install', duration_days: 5 },
  attributes: { skill: 'rf' },
  relations: [{ type: 'deliverable', targetId: 'd1' }],
  ownerId: 'eng', assigneeIds: ['eng'],
  plannedStart: '2026-12-20T00:00:00Z', plannedFinish: '2026-12-25T00:00:00Z',
  sources: [{ ref: 'doc:plan-v3' }], confidence: 0.9,
  current: { name: 'Install', duration_days: 3 },
};
const milestone: Init03DraftItem = {
  id: 'm1', kind: 'milestone',
  placement: { projectId, stageCode: 'execution', wbsPackageId: 'wp-1' },
  values: { name: 'Go-live' }, ownerId: 'pm',
  verificationCriteria: ['acceptance certificate signed'], verifierId: 'su',
  dependencies: [{ fromId: 't1', type: 'FS', lagDays: 0 }],
  sources: [{ ref: 'doc:charter' }], confidence: 0.8,
};

describe('init03 roles (318-320)', () => {
  it('accepts the full role model with one Executive = primary Sponsor', () => {
    expect(assertInit03RoleAssignments(projectId, assignments)).toHaveLength(assignments.length);
  });
  it('refuses a second Executive, a Sponsor/PM clash and widened actions', () => {
    expect(() => assertInit03RoleAssignments(projectId, [
      ...assignments, { userId: 'exec2', role: 'executive', projectId, isPrimary: true },
    ])).toThrow(/one Board Executive/);
    expect(() => assertInit03RoleAssignments(projectId, [
      { userId: 'x', role: 'sponsor', projectId, isPrimary: true },
      { userId: 'x', role: 'project_manager', projectId, isPrimary: true },
    ])).toThrow(/delegates/);
    expect(() => assertInit03RoleAssignments(projectId, [
      { userId: 'pmo', role: 'pmo', projectId, actions: ['approve_business_case'] },
    ])).toThrow(/cannot be widened/);
  });
  it('locked AI guards cannot be stored on', () => {
    const s = init03AiDraftSettingsFromStored({
      enabled: true, ai_can_approve: true, require_sources: false,
    });
    expect(s.ai_can_approve).toBe(false);
    expect(s.require_sources).toBe(true);
  });
});

describe('init03 ai draft', () => {
  it('proposes task + milestone with place, diff, sources and review gate', () => {
    const out = assessInit03AiDraft(settings, {
      projectId,
      actor: { id: 'eng', kind: 'human', assignments },
      items: [task, milestone],
    });
    expect(out.status).toBe('draft');
    expect(out.writes).toBe(false);
    expect(out.official_entry).toBe(false);
    expect(out.ai_can_approve).toBe(false);
    expect(out.items[0]!.diff).toContainEqual({ field: 'duration_days', before: 3, after: 5 });
    expect(out.review.within_pm_tolerance).toBe(true);
    expect(out.dashboard?.draft_items).toBe(2);
  });
  it('inherits the user scope: another Work Package is refused', () => {
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor: { id: 'eng', kind: 'human', assignments },
      items: [{ ...task, placement: { ...task.placement, wbsPackageId: 'wp-2' } }],
    })).toThrow(/inherits that scope/);
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor: { id: 'outsider', kind: 'human', assignments }, items: [task],
    })).toThrow(/not a member/);
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor: { id: 'eng', kind: 'ai', assignments }, items: [task],
    })).toThrow(/never as AI/);
  });
  it('refuses sourceless, ownerless, self-verified and baseline-touching drafts', () => {
    const actor = { id: 'pm', kind: 'human' as const, assignments };
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor, items: [{ ...task, sources: [] }],
    })).toThrow(/cites its sources/);
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor, items: [{ ...milestone, verifierId: 'pm' }],
    })).toThrow(/verified independently/);
    expect(() => assessInit03AiDraft(settings, {
      projectId, actor, items: [{ ...task, touchesFrozenBaseline: true }],
    })).toThrow(/approved change/);
  });
  it('outside Stage Tolerances approval escalates past the PM', () => {
    const out = assessInit03AiDraft(settings, {
      projectId, actor: { id: 'pm', kind: 'human', assignments },
      items: [task], scheduleShiftDays: 30,
    });
    expect(out.review.within_pm_tolerance).toBe(false);
    expect(out.review.approver_roles).not.toContain('project_manager');
  });
});

describe('init03 draft decision gate', () => {
  const base = { projectId, requestedBy: 'eng', reviewedBy: 'pmo' };
  it('review then approve by separated humans allows official entry only', () => {
    expect(decideInit03AiDraft(settings, {
      ...base, reviewedBy: null,
      actor: { id: 'pmo', kind: 'human', assignments }, action: 'review',
    }).status).toBe('reviewed');
    const approved = decideInit03AiDraft(settings, {
      ...base, actor: { id: 'pm', kind: 'human', assignments },
      action: 'approve', withinPmTolerance: true,
    });
    expect(approved.official_entry_allowed).toBe(true);
  });
  it('AI, requester, reviewer-approver and PMO-over-Board are refused', () => {
    expect(() => decideInit03AiDraft(settings, {
      ...base, actor: { id: 'pm', kind: 'ai', assignments }, action: 'approve',
    })).toThrow(/AI never/);
    expect(() => decideInit03AiDraft(settings, {
      ...base, actor: { id: 'eng', kind: 'human', assignments }, action: 'review',
    })).toThrow(/never reviews or approves their own/);
    expect(() => decideInit03AiDraft(settings, {
      ...base, actor: { id: 'pmo', kind: 'human', assignments },
      action: 'approve', withinPmTolerance: true,
    })).toThrow(/reviewer never approves|does not approve over the Board/);
    expect(() => decideInit03AiDraft(settings, {
      ...base, actor: { id: 'pm', kind: 'human', assignments }, action: 'activate',
    })).toThrow(/never sent, activated or published/);
  });
});
