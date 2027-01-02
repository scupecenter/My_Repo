/**
 * One owner for the project-initiation plan rules shared by the resource,
 * quality and communications slices (jscpd TOOLS4-FIND-20261215-02 wave 2):
 * settings validation/effective values, the governed AI-draft lifecycle,
 * the plan-ready verdict projection and the one role-authority model
 * (decisions 318-320). Each slice keeps its own plan shape, completeness
 * checks, permissions, audit events and error wording, named as config;
 * nothing here sends, commits or approves on its own.
 */

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  audit_event: string;
  notify: boolean;
  idempotency_key?: string;
  message_template?: string;
  recipients?: string[];
}

/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationSettings<T extends object>(defaults: T, patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in defaults)) bad.push(k);
    else if (typeof v !== typeof (defaults as Record<string, unknown>)[k]) bad.push(k);
  }
  return bad;
}

export function effectiveInitiationSettings<T extends object>(
  defaults: T, stored: unknown, clamp?: (out: T) => void,
): T {
  const out = { ...defaults };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof T)[]) {
      const v = (stored as Record<string, unknown>)[k as string];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k as string] = v;
    }
  }
  clamp?.(out);
  return out;
}

export interface InitiationPlanVerdictInput {
  plan: {
    project_ref: string; initiation_card_ref: string;
    plc_stage_ref: string | null; plc_gate_ref: string | null;
  };
  problems: string[];
  warnings: string[];
  notifyOnBlocked: boolean;
  /** e.g. initiation-resource / initiation-quality / initiation-communications */
  base: string;
  /** e.g. initiation_resource_plan */
  kindPrefix: string;
  /** e.g. pmo.allocation.initiation */
  auditPrefix: string;
  dashboardFields: Record<string, unknown>;
  extraTriggers?: InitiationTrigger[];
  /** Communications triggers also carry idempotency/template/recipients. */
  messageRecipients?: string[];
}

/** The ready/blocked verdict every initiation plan projects the same way. */
export function initiationPlanVerdict<T extends InitiationTrigger = InitiationTrigger>(
  input: Omit<InitiationPlanVerdictInput, 'extraTriggers'> & { extraTriggers?: T[] },
): {
  ready: boolean; problems: string[]; warnings: string[];
  dashboard_row: Record<string, unknown>; triggers: T[];
} {
  const { plan, problems, warnings } = input;
  const ready = problems.length === 0;
  const base = `${input.base}:${plan.initiation_card_ref}`;
  const kind = `${input.kindPrefix}_${ready ? 'ready' : 'blocked'}`;
  const readyKey = `${base}:${ready ? 'ready' : 'blocked'}`;
  const triggers: T[] = [{
    kind,
    dedupe_key: input.messageRecipients ? readyKey : `${readyKey}:${problems.join(',')}`,
    ...(input.messageRecipients ? {
      idempotency_key: readyKey,
      message_template: kind,
      recipients: ready ? [] : input.messageRecipients,
    } : {}),
    audit_event: `${input.auditPrefix}.plan_${ready ? 'ready' : 'blocked'}`,
    notify: input.notifyOnBlocked && !ready,
  } as T, ...(input.extraTriggers ?? [])];
  return {
    ready,
    problems,
    warnings,
    dashboard_row: {
      project_ref: plan.project_ref,
      initiation_card_ref: plan.initiation_card_ref,
      plc_stage_ref: plan.plc_stage_ref,
      plc_gate_ref: plan.plc_gate_ref,
      surface: 'pmo_dashboard',
      ready,
      ...input.dashboardFields,
      blockers: problems,
    },
    triggers,
  };
}

type InitiationDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationAiDraft {
  status: InitiationDraftStatus;
  official: false; // a draft is never the official record or a commitment
  target_place: string; // where approval would write
  target_ref: string;
  initiation_card_ref: string;
  project_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  values: Record<string, unknown>;
  attributes: Record<string, unknown>;
  relations: Record<string, string[]>;
  owner_id: string | null;
  dates: Record<string, string | null>;
  dependencies: string[];
  evidence_refs: string[];
  sources: Record<string, string>; // per field: source ref or 'inference'
  diff: { field: string; before: unknown; after: unknown; source: string }[];
  base_version: number;
  idempotency_key: string;
  audit_event: string;
  proposed_by: string;
  reviewed_by: string | null;
  approved_by: string | null;
}

export interface InitiationDraftInput {
  target_place: string;
  target_ref: string;
  initiation_card_ref: string;
  project_ref: string;
  plc_stage_ref?: string | null;
  plc_gate_ref?: string | null;
  current: Record<string, unknown>;
  proposed: Record<string, unknown>;
  attributes?: Record<string, unknown>;
  relations?: Record<string, string[]>;
  owner_id?: string | null;
  dates?: Record<string, string | null>;
  dependencies?: string[];
  evidence_refs?: string[];
  sources: Record<string, string>;
  base_version: number;
  proposed_by: string;
}

export interface InitiationDraftConfig {
  permissions: { review: string; approve: string };
  /** e.g. pmo.allocation.initiation */
  auditPrefix: string;
  /** e.g. initiation-resource-draft */
  idempotencyPrefix: string;
  disabledMessage: string;
  assertMessage: string;
  /** Communications drafts must cite evidence, valid dates, sourced attributes. */
  requireEvidence?: boolean;
  validateDates?: boolean;
  attributeSources?: boolean;
  hashIdempotency?: boolean;
  /** Communications: reviewer differs from proposer, approver from reviewer. */
  reviewerDiffers?: boolean;
  approverDiffersFromReviewer?: boolean;
}

export function buildInitiationAiDraft(
  cfg: InitiationDraftConfig, aiDraftEnabled: boolean, input: InitiationDraftInput,
): InitiationAiDraft {
  if (!aiDraftEnabled) throw new Error(cfg.disabledMessage);
  if (!input.target_place?.trim() || !input.target_ref?.trim()) throw new Error('draft_target_required');
  if (!input.initiation_card_ref?.trim() || !input.project_ref?.trim()) throw new Error('draft_relation_required');
  if (cfg.requireEvidence && !(input.evidence_refs ?? []).some((e) => e?.trim())) {
    throw new Error('draft_evidence_required');
  }
  if (cfg.validateDates) {
    for (const [k, v] of Object.entries(input.dates ?? {})) {
      if (v !== null && Number.isNaN(Date.parse(v))) throw new Error(`draft_date_invalid:${k}`);
    }
  }
  if (cfg.attributeSources) {
    for (const k of Object.keys(input.attributes ?? {})) {
      if (!input.sources[k]?.trim() && !input.sources[`attributes.${k}`]?.trim()) {
        throw new Error(`draft_source_required:attributes.${k}`);
      }
    }
  }
  const diff = Object.keys(input.proposed)
    .filter((f) => JSON.stringify(input.current[f] ?? null) !== JSON.stringify(input.proposed[f] ?? null))
    .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
    .map((field) => {
      const source = input.sources[field];
      if (!source?.trim()) throw new Error(`draft_source_required:${field}`);
      return { field, before: input.current[field] ?? null, after: input.proposed[field], source };
    });
  if (!diff.length) throw new Error('draft_empty: proposed values change nothing');
  const hash = cfg.hashIdempotency
    ? `:${[...JSON.stringify(diff)].reduce((h, c) => ((h * 31 + c.charCodeAt(0)) >>> 0), 7).toString(16)}`
    : '';
  return assembleInitiationAiDraft(input, diff,
    `${cfg.idempotencyPrefix}:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}${hash}`,
    `${cfg.auditPrefix}.ai_draft_created`);
}

/** The one draft shape every initiation slice assembles the same way. */
export function assembleInitiationAiDraft(
  input: InitiationDraftInput,
  diff: InitiationAiDraft['diff'],
  idempotencyKey: string,
  auditEvent: string,
): InitiationAiDraft {
  return {
    status: 'draft',
    official: false,
    target_place: input.target_place,
    target_ref: input.target_ref,
    initiation_card_ref: input.initiation_card_ref,
    project_ref: input.project_ref,
    plc_stage_ref: input.plc_stage_ref ?? null,
    plc_gate_ref: input.plc_gate_ref ?? null,
    values: { ...input.proposed },
    attributes: input.attributes ?? {},
    relations: input.relations ?? {},
    owner_id: input.owner_id ?? null,
    dates: input.dates ?? {},
    dependencies: input.dependencies ?? [],
    evidence_refs: input.evidence_refs ?? [],
    sources: { ...input.sources },
    diff,
    base_version: input.base_version,
    idempotency_key: idempotencyKey,
    audit_event: auditEvent,
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject/undo with current-permission re-check. AI
 * actors may only propose; approval needs the approve permission and a
 * human who is not the proposer. No official use, commitment or sending
 * before that. */
export function transitionInitiationAiDraft(
  cfg: InitiationDraftConfig,
  draft: InitiationAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationAiDraft & { revert_patch?: Record<string, unknown> } {
  const need = action === 'approve' || action === 'undo'
    ? cfg.permissions.approve
    : cfg.permissions.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    if (cfg.reviewerDiffers && actor.id === draft.proposed_by) {
      throw new Error('reviewer_must_differ_from_proposer');
    }
    return {
      ...draft, status: 'in_review',
      ...(cfg.reviewerDiffers ? { reviewed_by: actor.id } : {}),
      audit_event: `${cfg.auditPrefix}.ai_draft_in_review`,
    };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (cfg.approverDiffersFromReviewer && draft.reviewed_by && actor.id === draft.reviewed_by) {
      throw new Error('approver_must_differ_from_reviewer');
    }
    if (currentVersion !== undefined && currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: `${cfg.auditPrefix}.ai_draft_approved` };
  }
  if (action === 'reject') {
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: `${cfg.auditPrefix}.ai_draft_rejected` };
  }
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: `${cfg.auditPrefix}.ai_draft_undone`, revert_patch };
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationDraftApproved(cfg: InitiationDraftConfig, draft: InitiationAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — ${cfg.assertMessage}`);
  }
}

/* --- Role authority (decisions 318-320) -------------------------------
 * One role model per project: Users Admin, Steering Board/Committee,
 * Executive/Sponsor, PMO (controlling), Project Manager, Senior User,
 * Senior Supplier, independent Assurance, engineers, Quality, Finance,
 * Acceptance, Operations and Contractor. PMO Controlling governs above
 * the PM, but never overrides the Sponsor/Board, independent Assurance
 * or independent Acceptance. The PM decides inside stage tolerances;
 * beyond tolerance escalates. Senior User owns benefits and user
 * acceptance; Senior Supplier owns feasibility, resources and supplier
 * quality; Assurance is independent of delivery. Settings name the
 * holders per project; this verdict is the one authority calculator. */
export type InitiationRole =
  | 'users_admin' | 'steering_board' | 'executive_sponsor' | 'pmo_controlling'
  | 'project_manager' | 'senior_user' | 'senior_supplier' | 'assurance'
  | 'engineer' | 'quality' | 'finance' | 'acceptance' | 'operations'
  | 'contractor' | 'team_member';
export type InitiationAction =
  | 'manage_users' | 'approve_initiation' | 'set_tolerance' | 'exceed_tolerance'
  | 'accept_benefits' | 'accept_deliverable' | 'assure' | 'assign_work_package'
  | 'commit_resource' | 'approve_quality' | 'close_ncr' | 'release_finance'
  | 'accept_operations' | 'deliver_work' | 'override_decision'
  | 'review_draft' | 'approve_draft' | 'waive_qualification';
export const INITIATION_ROLE_MATRIX: Record<InitiationRole,
  { governance_rank: number; responsibilities: string[]; may: InitiationAction[]; may_not: string[] }> = {
  users_admin: { governance_rank: 1, responsibilities: ['user accounts, membership and role assignment'], may: ['manage_users'], may_not: ['approve_initiation', 'accept_deliverable', 'assure'] },
  steering_board: { governance_rank: 100, responsibilities: ['project direction, gate and exception decisions'], may: ['approve_initiation', 'set_tolerance', 'exceed_tolerance', 'override_decision', 'approve_draft', 'waive_qualification'], may_not: ['assure_own_decision'] },
  executive_sponsor: { governance_rank: 95, responsibilities: ['business case, benefits ownership with Senior User, tolerance escalation'], may: ['approve_initiation', 'set_tolerance', 'exceed_tolerance', 'accept_benefits', 'approve_draft', 'waive_qualification'], may_not: ['assure_own_decision'] },
  pmo_controlling: { governance_rank: 80, responsibilities: ['controlling governance above the PM: standards, stage control, exception routing'], may: ['review_draft', 'approve_draft', 'assign_work_package', 'commit_resource'], may_not: ['override_sponsor_or_board', 'override_assurance', 'override_independent_acceptance', 'waive_qualification'] },
  project_manager: { governance_rank: 60, responsibilities: ['delivery inside stage tolerances, team and Work Packages'], may: ['assign_work_package', 'deliver_work', 'review_draft'], may_not: ['exceed_tolerance_without_escalation', 'accept_own_deliverable', 'assure_own_project'] },
  senior_user: { governance_rank: 85, responsibilities: ['benefits, user needs and user acceptance'], may: ['accept_benefits', 'accept_deliverable', 'review_draft', 'approve_draft'], may_not: ['commit_supplier_resources'] },
  senior_supplier: { governance_rank: 85, responsibilities: ['feasibility, resources and supplier quality'], may: ['commit_resource', 'approve_quality', 'review_draft', 'approve_draft'], may_not: ['accept_benefits', 'assure_own_supply'] },
  assurance: { governance_rank: 90, responsibilities: ['independent assurance of viability, quality and control'], may: ['assure', 'review_draft'], may_not: ['deliver_work', 'approve_own_assurance'] },
  engineer: { governance_rank: 40, responsibilities: ['technical delivery of assigned Work Packages'], may: ['deliver_work'], may_not: ['accept_own_work'] },
  quality: { governance_rank: 55, responsibilities: ['quality plan, inspection, NCR/CAPA effectiveness'], may: ['approve_quality', 'close_ncr', 'review_draft'], may_not: ['close_own_capa_without_independent_reviewer'] },
  finance: { governance_rank: 55, responsibilities: ['budget, reserve and financial release'], may: ['release_finance', 'review_draft'], may_not: ['accept_deliverable'] },
  acceptance: { governance_rank: 70, responsibilities: ['independent acceptance against criteria and evidence'], may: ['accept_deliverable', 'review_draft', 'approve_draft'], may_not: ['accept_own_work'] },
  operations: { governance_rank: 55, responsibilities: ['operational readiness and handover acceptance'], may: ['accept_operations', 'review_draft'], may_not: ['approve_initiation'] },
  contractor: { governance_rank: 30, responsibilities: ['contracted delivery and evidence'], may: ['deliver_work'], may_not: ['accept_own_work', 'close_own_ncr', 'approve_draft'] },
  team_member: { governance_rank: 35, responsibilities: ['assigned Work Package tasks'], may: ['deliver_work'], may_not: ['accept_own_work'] },
};
export function initiationAuthority(input: {
  role: InitiationRole; action: InitiationAction;
  within_stage_tolerance?: boolean; actor_id?: string | null;
  owner_id?: string | null; proposer_id?: string | null;
}): { allowed: boolean; escalate_to: InitiationRole | null; reason: string } {
  const no = (escalate_to: InitiationRole | null, reason: string) => ({ allowed: false, escalate_to, reason });
  const yes = (reason: string) => ({ allowed: true, escalate_to: null, reason });
  if (input.action === 'override_decision' && input.role === 'pmo_controlling') {
    return no('executive_sponsor', 'PMO Controlling governs above the PM but never overrides Sponsor/Board, Assurance or independent Acceptance');
  }
  if ((input.action === 'accept_deliverable' || input.action === 'accept_benefits' || input.action === 'assure')
      && input.actor_id && input.owner_id && input.actor_id === input.owner_id) {
    return no('assurance', 'independent acceptance/assurance: the owner cannot accept or assure own work');
  }
  if (input.action === 'approve_draft' && input.actor_id && input.proposer_id && input.actor_id === input.proposer_id) {
    return no(null, 'draft approver must differ from the proposer; AI never approves');
  }
  if (input.role === 'project_manager' && input.within_stage_tolerance === false
      && ['assign_work_package', 'commit_resource', 'exceed_tolerance'].includes(input.action)) {
    return no('pmo_controlling', 'PM decides inside stage tolerances; beyond tolerance escalates to PMO Controlling, then Sponsor/Board');
  }
  const cell = INITIATION_ROLE_MATRIX[input.role];
  if (!cell) return no(null, `unknown role:${String(input.role)}`);
  if (cell.may.includes(input.action)) return yes(`${input.role} may ${input.action}`);
  const owner: Partial<Record<InitiationAction, InitiationRole>> = {
    manage_users: 'users_admin', approve_initiation: 'steering_board', set_tolerance: 'executive_sponsor',
    exceed_tolerance: 'steering_board', accept_benefits: 'senior_user', accept_deliverable: 'acceptance',
    assure: 'assurance', assign_work_package: 'project_manager', commit_resource: 'senior_supplier',
    approve_quality: 'quality', close_ncr: 'quality', release_finance: 'finance',
    accept_operations: 'operations', deliver_work: 'engineer', override_decision: 'steering_board',
    review_draft: 'pmo_controlling', approve_draft: 'executive_sponsor', waive_qualification: 'steering_board',
  };
  return no(owner[input.action] ?? null, `${input.role} may not ${input.action}; escalate to ${owner[input.action] ?? 'the accountable role'}`);
}
/** Role holders named per project in settings; missing accountable
 * roles block initiation approval, deputies only warn. */
export function assessInitiationRoleHolders(
  holders: Partial<Record<InitiationRole, string | null>>,
): { ready: boolean; problems: string[]; warnings: string[] } {
  const required: InitiationRole[] = ['executive_sponsor', 'pmo_controlling', 'project_manager',
    'senior_user', 'senior_supplier', 'assurance', 'quality', 'finance', 'acceptance', 'operations'];
  const problems = required.filter((r) => !holders[r]?.trim()).map((r) => `role_holder_required:${r}`);
  const ids = required.map((r) => holders[r]).filter(Boolean) as string[];
  if (holders.assurance && (holders.assurance === holders.project_manager || holders.assurance === holders.pmo_controlling)) {
    problems.push('assurance_must_be_independent_of_delivery_and_pmo');
  }
  if (holders.acceptance && holders.acceptance === holders.project_manager) problems.push('acceptance_must_be_independent_of_pm');
  const warnings = ids.length !== new Set(ids).size ? ['one_person_holds_multiple_accountable_roles'] : [];
  return { ready: problems.length === 0, problems, warnings };
}

