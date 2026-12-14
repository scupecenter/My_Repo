/**
 * INIT-03 + INIT-AI (Master PLC INIT-03/INIT-AI, decision 317; role
 * corrections decisions 318-320) — carrier #3873.
 *
 * Scope / WBS / Tasks / Milestones / Sequence / Workflow / Baseline
 * already live in this carrier (plc-wbs-sequence-rules.ts,
 * plc-wbs-assignment.ts, migrations 9648/9921). This module adds the
 * missing AI/Ask draft contract inside the project: AI analyses and
 * proposes a draft (place, values, attributes, relations, owner,
 * dates, dependencies, sources, diff) strictly with the requesting
 * user's own permissions, project membership and scope. A draft is
 * never official entry: Review and Approve are human, role-based and
 * separated, and AI can never approve, send, publish or activate.
 * Official entry after approval goes through the existing WBS /
 * dependency / workflow saves of this carrier — no second editor, no
 * parallel draft engine (the Ask draft store stays with its carrier).
 *
 * Role model (decisions 318-320): Users Admin, committee and chair,
 * Executive/Sponsor per project (several allowed, one primary, with a
 * deputy), PMO, PM, engineers, quality, finance, acceptance,
 * operations and contractor — full settings, scope and per-action
 * permissions. PRINCE2: one Board Executive owns the Business Case,
 * the Senior User owns benefits and acceptance, the Senior Supplier
 * owns feasibility, resources and quality; the PM works inside Stage
 * Tolerances and the team inside Work Packages. The Sponsor signs the
 * Charter and delegates to the PM; the primary Sponsor is the
 * Executive. PMO controlling sits above the PM in governance and
 * never overrides Sponsor/Board or independent acceptance.
 *
 * Pure module: it decides and computes, it writes nothing.
 * No completion claim.
 */

function fail(message: string): never {
  throw new Error(`init03 ai draft: ${message}`);
}
function req(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}
function iso(value: string, label: string): number {
  const t = Date.parse(value);
  if (Number.isNaN(t)) fail(`${label} must be an ISO instant`);
  return t;
}

/* --- Roles, scope and per-action permissions (318-320) --- */
export const INIT03_ROLES = [
  'users_admin', 'committee_chair', 'committee_member', 'executive',
  'sponsor', 'senior_user', 'senior_supplier', 'pmo',
  'project_manager', 'engineer', 'quality', 'finance', 'acceptance',
  'operations', 'contractor',
] as const;
export type Init03Role = (typeof INIT03_ROLES)[number];
export const INIT03_ACTIONS = [
  'assign_roles', 'propose_draft', 'review_draft', 'approve_draft',
  'approve_business_case', 'sign_charter', 'accept_deliverable',
  'verify_milestone', 'approve_change', 'publish_workflow',
  'freeze_baseline', 'escalate', 'view_dashboard',
] as const;
export type Init03Action = (typeof INIT03_ACTIONS)[number];

/** Default action matrix; settings may narrow it, never widen the locked rows. */
export const INIT03_ROLE_ACTIONS: Record<Init03Role, Init03Action[]> = {
  users_admin: ['assign_roles', 'view_dashboard'],
  committee_chair: ['review_draft', 'approve_draft', 'approve_change', 'escalate', 'view_dashboard'],
  committee_member: ['review_draft', 'view_dashboard'],
  executive: ['approve_draft', 'approve_business_case', 'sign_charter', 'approve_change', 'freeze_baseline', 'escalate', 'view_dashboard'],
  sponsor: ['approve_draft', 'sign_charter', 'approve_change', 'escalate', 'view_dashboard'],
  senior_user: ['review_draft', 'accept_deliverable', 'verify_milestone', 'view_dashboard'],
  senior_supplier: ['review_draft', 'approve_draft', 'view_dashboard'],
  pmo: ['propose_draft', 'review_draft', 'escalate', 'view_dashboard'],
  project_manager: ['propose_draft', 'review_draft', 'approve_draft', 'publish_workflow', 'escalate', 'view_dashboard'],
  engineer: ['propose_draft', 'view_dashboard'],
  quality: ['propose_draft', 'review_draft', 'verify_milestone', 'view_dashboard'],
  finance: ['review_draft', 'view_dashboard'],
  acceptance: ['review_draft', 'accept_deliverable', 'verify_milestone', 'view_dashboard'],
  operations: ['propose_draft', 'review_draft', 'verify_milestone', 'view_dashboard'],
  contractor: ['propose_draft'],
};
/** Locked: no setting grants these away from their owners. */
export const INIT03_LOCKED_ACTIONS: Partial<Record<Init03Action, Init03Role[]>> = {
  assign_roles: ['users_admin'],
  approve_business_case: ['executive'],
  sign_charter: ['sponsor', 'executive'],
  accept_deliverable: ['senior_user', 'acceptance'],
};

export interface Init03RoleAssignment {
  userId: string;
  role: Init03Role;
  projectId: string;
  stageCode?: string | null;
  workPackageId?: string | null;
  isPrimary?: boolean;
  deputyUserId?: string | null;
  validFrom?: string | null;
  validTo?: string | null;
  /** Narrowing only: a subset of the role matrix. */
  actions?: Init03Action[];
}

export function assertInit03RoleAssignments(
  projectId: string, assignments: Init03RoleAssignment[],
): Init03RoleAssignment[] {
  req(projectId, 'project id');
  const seen = new Set<string>();
  for (const a of assignments) {
    req(a.userId, 'assignment user');
    if (!INIT03_ROLES.includes(a.role)) fail(`unknown role ${a.role}`);
    if (a.projectId !== projectId) fail(`role ${a.role} is scoped to this project only`);
    const key = `${a.userId}:${a.role}:${a.stageCode ?? ''}:${a.workPackageId ?? ''}`;
    if (seen.has(key)) fail(`duplicate assignment ${key}`);
    seen.add(key);
    if (a.deputyUserId && a.deputyUserId === a.userId) fail('a deputy is never the holder');
    if (a.validFrom && a.validTo && iso(a.validTo, 'assignment end') < iso(a.validFrom, 'assignment start')) {
      fail('assignment validity never ends before it starts');
    }
    for (const action of a.actions ?? []) {
      if (!INIT03_ROLE_ACTIONS[a.role].includes(action)) {
        fail(`role ${a.role} cannot be widened to ${action}; settings only narrow`);
      }
      const locked = INIT03_LOCKED_ACTIONS[action];
      if (locked && !locked.includes(a.role)) fail(`${action} stays with ${locked.join('/')}`);
    }
  }
  const primaries = (role: Init03Role) =>
    assignments.filter((a) => a.role === role && a.isPrimary);
  // PRINCE2: exactly one Board Executive; several Sponsors, one primary.
  if (primaries('executive').length > 1) fail('one Board Executive per project (PRINCE2)');
  if (primaries('sponsor').length > 1) fail('several Sponsors, one primary');
  if (primaries('committee_chair').length > 1) fail('one committee chair primary');
  if (primaries('project_manager').length > 1) fail('one primary PM per project');
  const executive = primaries('executive')[0];
  const sponsor = primaries('sponsor')[0];
  if (executive && sponsor && executive.userId !== sponsor.userId) {
    fail('the primary Sponsor is the Executive');
  }
  const pm = primaries('project_manager')[0];
  if (executive && pm && executive.userId === pm.userId) {
    fail('the Executive delegates to the PM; they are never the same person');
  }
  if (sponsor && pm && sponsor.userId === pm.userId) {
    fail('the Sponsor signs the Charter and delegates; the PM is another person');
  }
  return assignments;
}

export function init03ActorCan(
  assignments: Init03RoleAssignment[],
  input: { userId: string; action: Init03Action; stageCode?: string | null; workPackageId?: string | null; at?: string },
): boolean {
  const at = input.at ? iso(input.at, 'decision time') : null;
  return assignments.some((a) => {
    if (a.userId !== input.userId) return false;
    const actions = a.actions ?? INIT03_ROLE_ACTIONS[a.role];
    if (!actions.includes(input.action)) return false;
    if (a.stageCode && input.stageCode && a.stageCode !== input.stageCode) return false;
    if (a.workPackageId && input.workPackageId && a.workPackageId !== input.workPackageId) return false;
    if (at !== null && a.validFrom && at < iso(a.validFrom, 'assignment start')) return false;
    if (at !== null && a.validTo && at > iso(a.validTo, 'assignment end')) return false;
    return true;
  });
}

/* --- Settings: full, with locked guards --- */
export interface Init03AiDraftSettings {
  enabled: boolean;
  kill_switch: boolean;
  require_sources: boolean;
  require_owner: boolean;
  require_review_before_approve: boolean;
  separate_requester_reviewer_approver: boolean;
  ai_can_approve: boolean;
  ai_can_send: boolean;
  ai_can_activate: boolean;
  ai_can_publish: boolean;
  max_items: number;
  min_confidence: number;
  /** PM approval ceiling inside Stage Tolerances (days of schedule shift). */
  pm_tolerance_days: number;
  notify_reviewers: boolean;
  dashboard_reflect: boolean;
}
export const INIT03_AI_DRAFT_DEFAULTS: Init03AiDraftSettings = {
  enabled: false, kill_switch: false,
  require_sources: true, require_owner: true,
  require_review_before_approve: true,
  separate_requester_reviewer_approver: true,
  ai_can_approve: false, ai_can_send: false,
  ai_can_activate: false, ai_can_publish: false,
  max_items: 200, min_confidence: 0.5, pm_tolerance_days: 5,
  notify_reviewers: true, dashboard_reflect: true,
};
export const INIT03_AI_DRAFT_LOCKED_KEYS = [
  'require_sources', 'require_owner', 'require_review_before_approve',
  'separate_requester_reviewer_approver',
] as const;
export function init03AiDraftSettingsFromStored(
  stored: Record<string, unknown>,
): Init03AiDraftSettings {
  const s: Init03AiDraftSettings = { ...INIT03_AI_DRAFT_DEFAULTS };
  for (const key of Object.keys(s) as (keyof Init03AiDraftSettings)[]) {
    const v = stored[key];
    if (typeof v === typeof s[key]) (s as unknown as Record<string, unknown>)[key] = v;
  }
  for (const key of INIT03_AI_DRAFT_LOCKED_KEYS) s[key] = true;
  // AI authority is not a setting: it can never be stored on.
  s.ai_can_approve = false; s.ai_can_send = false;
  s.ai_can_activate = false; s.ai_can_publish = false;
  if (!(s.max_items >= 1 && s.max_items <= 500)) fail('max_items stays within 1..500');
  if (!(s.min_confidence >= 0 && s.min_confidence <= 1)) fail('min_confidence stays within 0..1');
  if (!(s.pm_tolerance_days >= 0)) fail('pm_tolerance_days is never negative');
  return s;
}

/* --- The draft itself --- */
export type Init03DraftKind =
  'task' | 'milestone' | 'wbs_node' | 'sequence_link' | 'workflow_transition';
export interface Init03DraftSource { ref: string; title?: string; retrievedAt?: string }
export interface Init03DraftItem {
  id: string;
  kind: Init03DraftKind;
  /** Place: where the item belongs inside the project. */
  placement: {
    projectId: string; stageCode: string;
    wbsPackageId?: string | null; parentId?: string | null;
  };
  values: Record<string, string | number | boolean | null>;
  attributes?: Record<string, string | number | boolean | null>;
  relations?: { type: string; targetId: string }[];
  ownerId: string;
  assigneeIds?: string[];
  plannedStart?: string | null;
  plannedFinish?: string | null;
  dependencies?: { fromId: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lagDays: number }[];
  /** Milestone: independent verification, never by its owner. */
  verificationCriteria?: string[];
  verifierId?: string | null;
  /** Workflow transition proposal. */
  workflowFrom?: string | null;
  workflowTo?: string | null;
  workflowRoles?: Init03Role[];
  /** Touching a frozen baseline needs an approved change link (#3915). */
  touchesFrozenBaseline?: boolean;
  changeRequestId?: string | null;
  sources: Init03DraftSource[];
  confidence: number;
  /** Current official snapshot for the diff; null means create. */
  current?: Record<string, string | number | boolean | null> | null;
}
export interface Init03DraftActor {
  id: string;
  kind: 'human' | 'ai';
  isAdmin?: boolean;
  assignments: Init03RoleAssignment[];
}
export interface Init03DraftDiffEntry {
  field: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
}

export function init03DraftDiff(item: Init03DraftItem): Init03DraftDiffEntry[] {
  const merged = { ...item.values, ...(item.attributes ?? {}) };
  const diff: Init03DraftDiffEntry[] = [];
  for (const [field, after] of Object.entries(merged)) {
    const before = item.current?.[field] ?? null;
    if (before !== after) diff.push({ field, before, after });
  }
  return diff;
}

export function assessInit03AiDraft(
  settings: Init03AiDraftSettings,
  input: {
    projectId: string;
    actor: Init03DraftActor;
    items: Init03DraftItem[];
    existingIds?: string[];
    scheduleShiftDays?: number;
  },
) {
  if (!settings.enabled || settings.kill_switch) {
    fail('AI drafts are off by settings or the kill switch; refused closed');
  }
  req(input.projectId, 'project id');
  // AI proposes for a user; the actor is that user, never the AI itself.
  if (input.actor.kind !== 'human') fail('a draft is proposed with a user identity, never as AI');
  req(input.actor.id, 'actor id');
  assertInit03RoleAssignments(input.projectId, input.actor.assignments);
  const member = input.actor.assignments.some((a) => a.userId === input.actor.id);
  if (!member && !input.actor.isAdmin) {
    fail('the user is not a member of this project; AI inherits membership, never widens it');
  }
  if (!input.items.length) fail('a draft proposes at least one item');
  if (input.items.length > settings.max_items) fail(`a draft holds at most ${settings.max_items} items`);
  const ids = new Set<string>();
  const known = new Set([...(input.existingIds ?? [])]);
  for (const item of input.items) {
    req(item.id, 'draft item id');
    if (ids.has(item.id)) fail(`draft item ${item.id} is proposed once`);
    ids.add(item.id); known.add(item.id);
  }
  const items = input.items.map((item) => {
    if (item.placement.projectId !== input.projectId) {
      fail(`draft item ${item.id} placement is inside this project only`);
    }
    req(item.placement.stageCode, `draft item ${item.id} stage`);
    if (['task', 'milestone', 'wbs_node'].includes(item.kind) && !item.placement.wbsPackageId) {
      fail(`draft ${item.kind} ${item.id} names its WBS package`);
    }
    // The user's own scope: a Work-Package-scoped role proposes only there.
    const scoped = input.actor.assignments.filter((a) => a.userId === input.actor.id);
    const canPropose = input.actor.isAdmin || scoped.some((a) =>
      init03ActorCan([a], {
        userId: input.actor.id, action: 'propose_draft',
        stageCode: item.placement.stageCode,
        workPackageId: item.placement.wbsPackageId ?? null,
      }));
    if (!canPropose) {
      fail(`the user cannot propose a ${item.kind} in stage ${item.placement.stageCode} / package ${item.placement.wbsPackageId ?? '-'}; AI inherits that scope`);
    }
    if (settings.require_owner) req(item.ownerId, `draft item ${item.id} owner`);
    if (item.plannedStart && item.plannedFinish &&
        iso(item.plannedFinish, 'planned finish') < iso(item.plannedStart, 'planned start')) {
      fail(`draft item ${item.id} finish never precedes its start`);
    }
    if (item.kind === 'milestone') {
      if (!item.verificationCriteria?.length) {
        fail(`milestone ${item.id} states independent verification criteria`);
      }
      req(item.verifierId, `milestone ${item.id} verifier`);
      if (item.verifierId === item.ownerId) {
        fail(`milestone ${item.id} is verified independently, never by its owner`);
      }
    }
    if (item.kind === 'workflow_transition') {
      req(item.workflowFrom, 'workflow from state');
      req(item.workflowTo, 'workflow to state');
      if (item.workflowFrom === item.workflowTo) fail('a workflow transition changes state');
      if (!item.workflowRoles?.length) fail('a workflow transition names its allowed roles');
    }
    if (item.kind === 'sequence_link' && !item.dependencies?.length) {
      fail(`sequence draft ${item.id} names its dependency link`);
    }
    for (const dep of item.dependencies ?? []) {
      if (!known.has(dep.fromId)) fail(`dependency ${dep.fromId} exists in the project or the draft`);
      if (dep.fromId === item.id) fail('a sequence link never depends on itself');
      if (!Number.isFinite(dep.lagDays) || Math.abs(dep.lagDays) > 365) {
        fail('sequence lag/lead stays within a year');
      }
    }
    for (const rel of item.relations ?? []) {
      req(rel.type, 'relation type'); req(rel.targetId, 'relation target');
    }
    if (item.touchesFrozenBaseline && !item.changeRequestId) {
      fail(`draft item ${item.id} touches a frozen baseline only through an approved change (#3915)`);
    }
    if (settings.require_sources) {
      if (!item.sources?.length) fail(`draft item ${item.id} cites its sources; nothing is invented`);
      for (const source of item.sources) req(source.ref, `draft item ${item.id} source ref`);
      const unavailable = item.sources.every((s) => s.ref === 'unavailable');
      if (unavailable && item.confidence > 0.5) {
        fail(`draft item ${item.id} without a source states low confidence, never a guess`);
      }
    }
    if (!(item.confidence >= settings.min_confidence && item.confidence <= 1)) {
      fail(`draft item ${item.id} confidence meets the settings floor`);
    }
    return {
      id: item.id, kind: item.kind, placement: item.placement,
      owner_id: item.ownerId, assignee_ids: item.assigneeIds ?? [],
      planned_start: item.plannedStart ?? null,
      planned_finish: item.plannedFinish ?? null,
      dependencies: item.dependencies ?? [], relations: item.relations ?? [],
      sources: item.sources, confidence: item.confidence,
      diff: init03DraftDiff(item),
    };
  });
  const shift = Math.abs(input.scheduleShiftDays ?? 0);
  const withinPmTolerance = shift <= settings.pm_tolerance_days;
  return {
    status: 'draft' as const,
    writes: false, official_entry: false,
    ai_can_approve: false, ai_can_send: false,
    ai_can_activate: false, ai_can_publish: false,
    project_id: input.projectId, requested_by: input.actor.id,
    items,
    review: {
      required: true,
      reviewer_roles: ['project_manager', 'pmo', 'senior_user', 'senior_supplier', 'quality'] as Init03Role[],
      approver_roles: (withinPmTolerance
        ? ['project_manager', 'senior_supplier', 'sponsor', 'executive', 'committee_chair']
        : ['sponsor', 'executive', 'committee_chair']) as Init03Role[],
      within_pm_tolerance: withinPmTolerance,
      separate_requester_reviewer_approver: true,
      pmo_controlling: 'review/escalate above the PM; never overrides Sponsor/Board or independent acceptance',
    },
    triggers: [
      'draft_proposed', 'draft_reviewed', 'draft_approved', 'draft_rejected',
      'critical_path_recalculate', 'milestone_gate_recheck',
    ],
    automation: {
      notify_reviewers: settings.notify_reviewers,
      recalculate: ['critical_path', 'milestone', 'gate', 'pmo_dashboard'],
      official_entry_via: 'existing WBS/dependency/workflow saves after human approval',
    },
    dashboard: settings.dashboard_reflect
      ? {
          project_id: input.projectId,
          draft_items: items.length,
          by_kind: items.reduce<Record<string, number>>((acc, i) => {
            acc[i.kind] = (acc[i.kind] ?? 0) + 1; return acc;
          }, {}),
          pending_review: items.length,
        }
      : null,
  };
}

/** Human Review/Approve gate. AI actions are refused by construction. */
export function decideInit03AiDraft(
  settings: Init03AiDraftSettings,
  input: {
    projectId: string;
    requestedBy: string;
    reviewedBy?: string | null;
    actor: Init03DraftActor;
    action: 'review' | 'approve' | 'reject' | 'send' | 'activate' | 'publish';
    withinPmTolerance?: boolean;
  },
) {
  if (['send', 'activate', 'publish'].includes(input.action)) {
    fail('a draft is never sent, activated or published from the draft gate; official entry follows human approval through the existing saves');
  }
  if (input.actor.kind !== 'human') fail('AI never reviews, approves or rejects a draft');
  assertInit03RoleAssignments(input.projectId, input.actor.assignments);
  const mine = input.actor.assignments.filter((a) => a.userId === input.actor.id);
  const hasRole = (roles: Init03Role[]) => mine.some((a) => roles.includes(a.role));
  if (settings.separate_requester_reviewer_approver && input.actor.id === input.requestedBy) {
    fail('the requester never reviews or approves their own AI draft');
  }
  if (input.action === 'review') {
    if (!hasRole(['project_manager', 'pmo', 'senior_user', 'senior_supplier', 'quality', 'committee_member', 'committee_chair'])) {
      fail('review is by PM/PMO/Senior User/Senior Supplier/quality/committee role');
    }
    return { status: 'reviewed' as const, official_entry_allowed: false, reviewed_by: input.actor.id };
  }
  if (settings.require_review_before_approve && !input.reviewedBy) {
    fail('review precedes approval');
  }
  if (settings.separate_requester_reviewer_approver && input.reviewedBy === input.actor.id) {
    fail('the reviewer never approves the same draft');
  }
  if (input.action === 'approve') {
    const approvers: Init03Role[] = input.withinPmTolerance
      ? ['project_manager', 'senior_supplier', 'sponsor', 'executive', 'committee_chair']
      : ['sponsor', 'executive', 'committee_chair'];
    if (!hasRole(approvers)) {
      fail(input.withinPmTolerance
        ? 'approval is by PM (inside Stage Tolerances), Senior Supplier, Sponsor, Executive or committee chair; PMO controlling reviews and escalates, it does not approve over the Board'
        : 'outside Stage Tolerances approval escalates to Sponsor/Executive/committee chair');
    }
    return {
      status: 'approved' as const, official_entry_allowed: true,
      approved_by: input.actor.id,
      official_entry_via: 'existing WBS/dependency/workflow saves',
      ai_can_send: false, ai_can_activate: false, ai_can_publish: false,
    };
  }
  if (!hasRole(['project_manager', 'pmo', 'sponsor', 'executive', 'committee_chair'])) {
    fail('rejection is by PM/PMO/Sponsor/Executive/committee chair');
  }
  return { status: 'rejected' as const, official_entry_allowed: false, rejected_by: input.actor.id };
}
