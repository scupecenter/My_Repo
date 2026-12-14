/**
 * PLC Ask draft contract (carrier #3799, the AI/Ask carrier) — the Ask
 * half of PLC-075, PLC-091 and PLC-093.
 *
 * AI/Ask over Project Life Cycle data is proposal/Diff/draft only: the
 * context is built under the requester's own permission, every claim
 * carries a source, a proposed value is never official before an
 * authorized human accepts it, and applying a proposal to an internal
 * draft needs a second, separate action key plus an authorized
 * acknowledgement and permission/version checks. No external execution,
 * no automatic approval, no activation. Pure: no model call, no write —
 * the existing Ask doors execute.
 */

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function nonEmpty(v: string | undefined | null, msg: string): string {
  req(typeof v === 'string' && v.trim().length > 0, msg);
  return (v as string).trim();
}

export interface PlcAskProposal {
  mode: 'proposal_only';
  proposalKey: string;
  claims: Array<{ text: string; sourceRef: string }>;
  diff: Array<{ field: string; from: unknown; to: unknown; source: string; confidence: number }>;
  official: false;
}

/** Build a sourced PLC proposal/Diff under the requester's permission. */
export function buildPlcAskProposal(i: {
  requesterAuthorized: boolean; proposalKey: string;
  claims: Array<{ text: string; sourceRef?: string }>;
  diff: Array<{ field: string; from: unknown; to: unknown; source: string; confidence: number }>;
}): PlcAskProposal {
  req(i.requesterAuthorized, 'Ask context requires requester permission');
  const claims = i.claims.map((c) => ({
    text: nonEmpty(c.text, 'claim text required'),
    sourceRef: nonEmpty(c.sourceRef, 'every AI claim needs a source'),
  }));
  for (const d of i.diff) {
    nonEmpty(d.source, 'every proposed value needs a source');
    req(d.confidence >= 0 && d.confidence <= 1, 'confidence must be within 0..1');
  }
  return {
    mode: 'proposal_only',
    proposalKey: nonEmpty(i.proposalKey, 'proposal key required'),
    claims, diff: i.diff, official: false,
  };
}

/** Apply a proposal to an INTERNAL draft only: second key, authorized
 *  acknowledgement, permission and version checks; compensating rollback;
 *  never external, never an approval, never an activation. */
export function plcAskApplyDecision(i: {
  proposalKey: string; actionKey?: string; authorizedAck?: boolean;
  permissionOk?: boolean; versionOk?: boolean;
  external?: boolean; approve?: boolean; activate?: boolean;
}): { decision: 'proposal_only' | 'apply_internal_draft'; rollback: 'compensating'; official: false } {
  nonEmpty(i.proposalKey, 'proposal key required');
  req(!i.external, 'AI never executes externally');
  req(!i.approve, 'AI never approves');
  req(!i.activate, 'AI never activates');
  if (!i.actionKey) return { decision: 'proposal_only', rollback: 'compensating', official: false };
  req(i.actionKey !== i.proposalKey, 'proposal and action are two separate keys');
  req(Boolean(i.authorizedAck && i.permissionOk && i.versionOk),
    'applying an AI draft needs authorized ack, permission and version checks');
  return { decision: 'apply_internal_draft', rollback: 'compensating', official: false };
}

/**
 * PMI/PRINCE2 report context for Ask (topic 9, Ask side): exception,
 * checkpoint and highlight reports assembled in the Report Center (#4015)
 * and communicated through the notifications unit (#3889) can be asked
 * about here — as a sourced, proposal-only context. The context carries
 * the report dedupe key, its lineage and its decision/tolerance/stage
 * references; a claim without a source, an exception without a decision
 * reference, or a decision reference that does not match the report's own
 * is refused. Ask never issues, approves or re-sends the report.
 */
export interface PmiReportAskContext {
  mode: 'proposal_only';
  official: false;
  template_key: string;
  project_ref: string;
  period: string;
  dedupe_key: string;
  decision_ref: string | null;
  tolerance_ref: string | null;
  stage_ref: string | null;
  claims: Array<{ text: string; sourceRef: string }>;
  lineage: Array<{ report_key: string; as_of: string; definition_version: number }>;
  surface: 'wide' | 'mobile' | 'connect' | 'field';
  suggested_questions: string[];
}

export function buildPmiReportAskContext(i: {
  requesterAuthorized: boolean;
  templateKey: string;
  projectRef: string;
  period: string;
  dedupeKey: string;
  decisionRef?: string | null;
  /** The decision reference the caller claims; must match the report's. */
  claimedDecisionRef?: string | null;
  toleranceRef?: string | null;
  stageRef?: string | null;
  claims: Array<{ text: string; sourceRef?: string }>;
  lineage: Array<{ report_key: string; as_of: string; definition_version: number }>;
  surface?: 'wide' | 'mobile' | 'connect' | 'field';
}): PmiReportAskContext {
  req(i.requesterAuthorized, 'Ask context requires requester permission');
  const template = nonEmpty(i.templateKey, 'template required');
  if (template === 'exception') {
    req(Boolean(i.decisionRef?.trim()), 'an exception report context needs its decision reference');
    req(Boolean(i.toleranceRef?.trim()), 'an exception report context needs its tolerance reference');
  }
  if (template === 'checkpoint' || template === 'end_stage') {
    req(Boolean(i.stageRef?.trim()), 'a checkpoint context needs its stage reference');
  }
  if (i.claimedDecisionRef != null && i.claimedDecisionRef !== (i.decisionRef ?? null)) {
    req(false, 'decision reference does not match the report');
  }
  const claims = i.claims.map((c) => ({
    text: nonEmpty(c.text, 'claim text required'),
    sourceRef: nonEmpty(c.sourceRef, 'every AI claim needs a source'),
  }));
  for (const l of i.lineage) {
    nonEmpty(l.report_key, 'lineage report key required');
    nonEmpty(l.as_of, 'lineage as-of required');
    req(Number.isInteger(l.definition_version) && l.definition_version >= 1,
      'lineage definition version required');
  }
  return {
    mode: 'proposal_only',
    official: false,
    template_key: template,
    project_ref: nonEmpty(i.projectRef, 'project required'),
    period: nonEmpty(i.period, 'period required'),
    dedupe_key: nonEmpty(i.dedupeKey, 'report dedupe key required'),
    decision_ref: i.decisionRef?.trim() || null,
    tolerance_ref: i.toleranceRef?.trim() || null,
    stage_ref: i.stageRef?.trim() || null,
    claims,
    lineage: i.lineage,
    surface: i.surface ?? 'wide',
    suggested_questions: template === 'exception'
      ? ['What breached tolerance, and what decision is asked?', 'What are the options and their impact?']
      : template === 'checkpoint'
        ? ['What was done since the last checkpoint?', 'What is forecast for the next checkpoint?']
        : ['What changed this period?', 'Which decisions are asked?'],
  };
}

/**
 * INIT-AI / Fully Supporting Ask (decision 317): one clear, easy Ask in
 * every suitable place — initiation, projects, tasks, milestones,
 * workflow, WBS, sequence, risks, resources, quality, finance, contracts,
 * documents, reports, tables, Dashboard, PMO, Connect and mobile — and
 * explanation-only inside Settings. Ask analyses only data the requester
 * may already see (own permissions, membership, scope and records) and
 * creates Drafts only: place, values, attributes, relations, owner, dates
 * and dependencies are proposed with sources and a Diff for Review; Approve
 * belongs solely to an authorized human who is not the draft creator. AI
 * never approves, sends, activates or changes evidence, and Ask never
 * blocks the underlying work (non-blocking, no stacking over tables/forms).
 */
export const ASK_SUPPORT_SURFACES = [
  'initiation', 'projects', 'tasks', 'milestones', 'workflow', 'wbs',
  'sequence', 'risks', 'resources', 'quality', 'finance', 'contracts',
  'documents', 'reports', 'tables', 'dashboard', 'pmo', 'connect',
  'mobile', 'settings',
] as const;
export type AskSupportSurface = (typeof ASK_SUPPORT_SURFACES)[number];

export interface AskDisplaySettings {
  show: boolean;
  position: 'header' | 'navigation' | 'floating_restricted';
  size: 'compact' | 'standard' | 'wide';
  shortcut: string | null;
  excluded_surfaces: AskSupportSurface[];
}

/** Resolve where Ask appears. Settings is explanation-only; tables keep a
 *  fixed header entry (never a floating button over the work); mobile and
 *  Connect use the restricted navigation entry with a bottom panel. */
export function resolveAskPlacement(
  cfg: AskDisplaySettings,
  surface: AskSupportSurface,
): { visible: boolean; entry: string; panel: string; size: string; shortcut: string | null; mode: 'draft_support' | 'explain_only'; blocks_work: false } {
  req(ASK_SUPPORT_SURFACES.includes(surface), 'unknown Ask surface');
  const visible = cfg.show && !cfg.excluded_surfaces.includes(surface);
  const bottom = surface === 'mobile' || surface === 'connect';
  const entry = bottom ? 'navigation_restricted'
    : cfg.position === 'floating_restricted' && surface !== 'tables' ? 'floating_restricted'
    : cfg.position === 'navigation' ? 'navigation' : 'header_fixed';
  return {
    visible, entry, panel: bottom ? 'bottom' : 'contextual_side',
    size: cfg.size, shortcut: cfg.shortcut,
    mode: surface === 'settings' ? 'explain_only' : 'draft_support',
    blocks_work: false,
  };
}

export interface FullySupportingDraftInput {
  surface: AskSupportSurface;
  /** Authorized context: the requester's own permission/membership/scope. */
  requester: { id: string; member: boolean; permissions: string[]; scope_refs: string[] };
  context_ref: string;
  draft: {
    kind: string;
    /** Where the draft would sit, inside the requester's scope. */
    place_ref: string;
    values: Record<string, unknown>;
    attributes?: Record<string, unknown>;
    relations?: Array<{ type: string; target_ref: string }>;
    owner_id?: string | null;
    starts_at?: string | null;
    due_at?: string | null;
    dependencies?: string[];
    /** One source per proposed value/attribute key; nothing invented. */
    sources: Record<string, string>;
    diff: Array<{ field: string; from: unknown; to: unknown; source: string }>;
  };
  /** AI intent flags: any true value is refused outright. */
  ai_action?: { approve?: boolean; send?: boolean; activate?: boolean; change_evidence?: boolean };
}

export interface FullySupportingDraft {
  mode: 'draft_only';
  official: false;
  surface: AskSupportSurface;
  context_ref: string;
  place_ref: string;
  kind: string;
  values: Record<string, unknown>;
  attributes: Record<string, unknown>;
  relations: Array<{ type: string; target_ref: string }>;
  owner_id: string | null;
  starts_at: string | null;
  due_at: string | null;
  dependencies: string[];
  sources: Record<string, string>;
  diff: FullySupportingDraftInput['draft']['diff'];
  review: { state: 'awaiting_review'; creator_id: string; approve_permission: string };
  forbidden_for_ai: ['approve', 'send', 'activate', 'change_evidence'];
}

/** Build a reviewable Draft for any suitable surface. Refuses data outside
 *  the requester's scope, unsourced values, inverted dates, self-approval
 *  setups and any AI approve/send/activate/evidence change. Settings is
 *  explanation-only: no draft may be created there. */
export function buildFullySupportingDraft(i: FullySupportingDraftInput): FullySupportingDraft {
  req(ASK_SUPPORT_SURFACES.includes(i.surface), 'unknown Ask surface');
  req(i.surface !== 'settings', 'Ask in Settings explains only; it creates no draft');
  req(i.requester.member, 'Ask requires project membership');
  req(i.requester.permissions.includes('ask.read'), 'Ask analysis requires the requester read permission');
  req(i.requester.permissions.includes('ask.propose_draft'), 'Ask drafts require the requester propose permission');
  const contextRef = nonEmpty(i.context_ref, 'authorized context required');
  req(i.requester.scope_refs.includes(contextRef), 'context is outside the requester scope');
  const placeRef = nonEmpty(i.draft.place_ref, 'draft place required');
  req(i.requester.scope_refs.includes(placeRef), 'draft place is outside the requester scope');
  req(!i.ai_action?.approve, 'AI never approves');
  req(!i.ai_action?.send, 'AI never sends');
  req(!i.ai_action?.activate, 'AI never activates');
  req(!i.ai_action?.change_evidence, 'AI never changes evidence');
  const keys = [...Object.keys(i.draft.values), ...Object.keys(i.draft.attributes ?? {})];
  req(keys.length > 0, 'draft needs at least one proposed value');
  for (const k of keys) nonEmpty(i.draft.sources[k], `every proposed value needs a source: ${k}`);
  for (const d of i.draft.diff) nonEmpty(d.source, 'every Diff hunk needs a source');
  req(i.draft.diff.length > 0, 'draft needs a Diff for review');
  const starts = i.draft.starts_at ?? null;
  const due = i.draft.due_at ?? null;
  for (const [label, v] of [['starts_at', starts], ['due_at', due]] as const) {
    if (v !== null) req(Number.isFinite(Date.parse(v)), `invalid draft date: ${label}`);
  }
  if (starts && due) req(Date.parse(starts) <= Date.parse(due), 'draft start must not be after its due date');
  for (const r of i.draft.relations ?? []) {
    nonEmpty(r.type, 'relation type required');
    req(i.requester.scope_refs.includes(r.target_ref), 'relation target is outside the requester scope');
  }
  for (const dep of i.draft.dependencies ?? []) {
    req(i.requester.scope_refs.includes(dep), 'dependency is outside the requester scope');
  }
  return {
    mode: 'draft_only', official: false, surface: i.surface,
    context_ref: contextRef, place_ref: placeRef,
    kind: nonEmpty(i.draft.kind, 'draft kind required'),
    values: i.draft.values, attributes: i.draft.attributes ?? {},
    relations: i.draft.relations ?? [], owner_id: i.draft.owner_id ?? null,
    starts_at: starts, due_at: due, dependencies: i.draft.dependencies ?? [],
    sources: i.draft.sources, diff: i.draft.diff,
    review: { state: 'awaiting_review', creator_id: i.requester.id, approve_permission: 'ask.draft.approve' },
    forbidden_for_ai: ['approve', 'send', 'activate', 'change_evidence'],
  };
}

/** Review/Approve gate: only an authorized human other than the creator may
 *  approve a draft into the owning surface's normal door. AI is never the
 *  approver and approval here sends/activates nothing by itself. */
export function fullySupportingApproveDecision(i: {
  draft: FullySupportingDraft;
  approver: { id: string; member: boolean; permissions: string[]; is_ai?: boolean };
}): { decision: 'approved_for_owning_door'; sends: false; activates: false } {
  req(!i.approver.is_ai, 'AI never approves');
  req(i.approver.member, 'approver requires project membership');
  req(i.approver.permissions.includes(i.draft.review.approve_permission),
    'approve requires the draft approve permission');
  req(i.approver.id !== i.draft.review.creator_id, 'draft creator cannot approve their own draft');
  return { decision: 'approved_for_owning_door', sends: false, activates: false };
}

/**
 * Role governance (decisions 318-320), applied to AI/Ask drafts: every
 * project has a Users Admin, a committee (members + chair), Executive/
 * Sponsor (one or more, with a lead accountable and a deputy), PMO, PM,
 * engineers, quality, finance, acceptance, operations and contractor —
 * with complete settings/permissions per role. The Board Executive is the
 * single owner of the Business Case; the Senior User owns benefits and
 * acceptance; the Senior Supplier owns feasibility, resources and quality;
 * the PM acts inside stage tolerance. PMO is Controlling by default —
 * governance above the PM, without daily leadership and without bypassing
 * Sponsor/Board or independent acceptance; Directive PMO exists only when
 * an Admin activates it. AI/Ask drafts inherit none of these authorities:
 * Review/Approve follows this matrix with the approver's own permission.
 */
export const PROJECT_ROLES = [
  'users_admin', 'committee_chair', 'committee_member', 'executive_sponsor',
  'board_executive', 'senior_user', 'senior_supplier', 'pmo', 'pm',
  'engineer', 'quality', 'finance', 'acceptance', 'operations', 'contractor',
] as const;
export type ProjectRole = (typeof PROJECT_ROLES)[number];
export type GovernanceDecisionKind =
  | 'business_case' | 'benefits_acceptance' | 'feasibility_resources_quality'
  | 'stage_delivery' | 'governance_oversight' | 'directive_delivery'
  | 'users_permissions' | 'committee_decision' | 'draft_approve';

export interface ProjectRoleAssignment {
  role: ProjectRole;
  user_ids: string[];
  /** Lead accountable where a role may have several holders (Sponsor). */
  lead_user_id?: string | null;
  deputy_user_id?: string | null;
}

export function projectRoleProblems(
  assignments: ProjectRoleAssignment[],
  settings: { pmo_mode?: 'controlling' | 'directive'; directive_activated_by_admin?: boolean },
): string[] {
  const problems: string[] = [];
  const byRole = new Map(assignments.map((a) => [a.role, a]));
  for (const role of PROJECT_ROLES) {
    if (!byRole.get(role)?.user_ids.length) problems.push(`role_unassigned:${role}`);
  }
  const board = byRole.get('board_executive');
  if (board && board.user_ids.length !== 1) problems.push('board_executive_must_be_single');
  const sponsor = byRole.get('executive_sponsor');
  if (sponsor && sponsor.user_ids.length > 0) {
    if (!sponsor.lead_user_id || !sponsor.user_ids.includes(sponsor.lead_user_id)) {
      problems.push('sponsor_lead_required');
    }
    if (!sponsor.deputy_user_id || !sponsor.user_ids.includes(sponsor.deputy_user_id)
      || sponsor.deputy_user_id === sponsor.lead_user_id) {
      problems.push('sponsor_deputy_required');
    }
  }
  const mode = settings.pmo_mode ?? 'controlling';
  if (mode === 'directive' && settings.directive_activated_by_admin !== true) {
    problems.push('pmo_directive_requires_admin_activation');
  }
  return problems;
}

/** Who may decide what. PMO Controlling oversees governance above the PM
 *  but never leads daily delivery and never bypasses Sponsor/Board or
 *  independent acceptance; only an Admin-activated Directive PMO directs
 *  delivery, and even then acceptance stays independent. */
export function governanceAuthority(i: {
  kind: GovernanceDecisionKind;
  actor_roles: ProjectRole[];
  within_stage_tolerance?: boolean;
  pmo_mode?: 'controlling' | 'directive';
  directive_activated_by_admin?: boolean;
}): { allowed: boolean; reason: string } {
  const has = (r: ProjectRole) => i.actor_roles.includes(r);
  switch (i.kind) {
    case 'business_case':
      return has('board_executive')
        ? { allowed: true, reason: 'board_executive_owns_business_case' }
        : { allowed: false, reason: 'business_case_belongs_to_board_executive' };
    case 'benefits_acceptance':
      return has('senior_user') || has('acceptance')
        ? { allowed: true, reason: 'senior_user_owns_benefits_and_acceptance' }
        : { allowed: false, reason: 'acceptance_is_independent_of_pmo_and_pm' };
    case 'feasibility_resources_quality':
      return has('senior_supplier')
        ? { allowed: true, reason: 'senior_supplier_owns_feasibility_resources_quality' }
        : { allowed: false, reason: 'feasibility_belongs_to_senior_supplier' };
    case 'stage_delivery':
      if (has('pm')) {
        return i.within_stage_tolerance === true
          ? { allowed: true, reason: 'pm_inside_stage_tolerance' }
          : { allowed: false, reason: 'pm_outside_stage_tolerance_escalates' };
      }
      return { allowed: false, reason: 'daily_delivery_belongs_to_pm' };
    case 'governance_oversight':
      return has('pmo') || has('committee_chair') || has('executive_sponsor')
        ? { allowed: true, reason: 'pmo_controlling_governance_oversight' }
        : { allowed: false, reason: 'oversight_belongs_to_pmo_committee_sponsor' };
    case 'directive_delivery':
      return has('pmo') && i.pmo_mode === 'directive' && i.directive_activated_by_admin === true
        ? { allowed: true, reason: 'directive_pmo_admin_activated' }
        : { allowed: false, reason: 'directive_pmo_requires_admin_activation' };
    case 'users_permissions':
      return has('users_admin')
        ? { allowed: true, reason: 'users_admin_owns_users_and_permissions' }
        : { allowed: false, reason: 'users_permissions_belong_to_users_admin' };
    case 'committee_decision':
      return has('committee_chair')
        ? { allowed: true, reason: 'committee_chair_records_committee_decision' }
        : { allowed: false, reason: 'committee_decision_needs_chair' };
    case 'draft_approve':
      return i.actor_roles.length > 0
        ? { allowed: true, reason: 'authorized_role_holder_reviews_draft' }
        : { allowed: false, reason: 'draft_approve_needs_project_role' };
  }
}
