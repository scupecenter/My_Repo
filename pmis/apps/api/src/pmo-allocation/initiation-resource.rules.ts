/**
 * Project-initiation Resource/Team/Competence plan (Ahmed, 2026-12-14):
 * the initiation slice of this carrier. Allocation, request-and-commit,
 * workforce planning and qualification eligibility already live here;
 * this module adds only what initiation needs and nothing parallel:
 * whether the resource plan on the initiation card is complete enough
 * to approve (critical roles named and owned, dated FTE demand, a
 * competent holder or a dated hiring/contracting action for every
 * critical role, ongoing competence review), how it projects to
 * PMO/Dashboard and PLC gates, which automation triggers it emits, and
 * the governed AI-draft lifecycle for drafting the plan or a
 * team/competence record. Competence verdicts come from
 * qualification.rules — one calculator, no second eligibility engine.
 * An AI draft is never official, never a commitment (no request, commit
 * or assignment) and never sent before a permitted human approves it.
 */
import {
  effectiveQualificationSettings, qualificationEligibility,
  type CompetencyRow,
  type QualificationSettings,
} from './qualification.rules';

export const INITIATION_RESOURCE_PERMISSIONS = {
  view: 'pmo.allocation.initiation.view',
  edit: 'pmo.allocation.initiation.edit',
  review: 'pmo.allocation.initiation.review',
  approve: 'pmo.allocation.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationResourceSettings {
  enabled: boolean;
  plan_required: boolean;
  require_critical_role_holder: boolean;
  require_competence_evidence: boolean;
  competence_review_cadence_days: number;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
const INITIATION_RESOURCE_SETTINGS_DEFAULTS: InitiationResourceSettings = {
  enabled: true,
  plan_required: true,
  require_critical_role_holder: true,
  require_competence_evidence: true,
  competence_review_cadence_days: 90,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationResourceSettings(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in INITIATION_RESOURCE_SETTINGS_DEFAULTS)) bad.push(k);
    else if (typeof v !== typeof INITIATION_RESOURCE_SETTINGS_DEFAULTS[k as keyof InitiationResourceSettings]) bad.push(k);
  }
  return bad;
}
export function effectiveInitiationResourceSettings(stored: unknown): InitiationResourceSettings {
  const out = { ...INITIATION_RESOURCE_SETTINGS_DEFAULTS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof InitiationResourceSettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  out.competence_review_cadence_days = Math.min(730, Math.max(1, Math.trunc(out.competence_review_cadence_days)));
  return out;
}

interface InitiationRole {
  ref: string;
  title: string;
  critical: boolean;
  skill_code: string | null;
  fte: number;
  start_date: string | null;
  end_date: string | null;
  role_owner_id: string | null;
  holder_id: string | null;
  holder_competencies: CompetencyRow[];
  /** Dated hiring/contracting action when no holder is named yet. */
  fill_action: { owner_id: string | null; due_date: string | null } | null;
  deputy_id: string | null;
}
export interface InitiationResourcePlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  team_lead_id: string | null;
  roles: InitiationRole[];
  next_competence_review_date: string | null;
}

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  audit_event: string;
  notify: boolean;
}

/** Completeness verdict for the initiation Resource/Team plan. Problems
 * block initiation approval; warnings (expiring competence, missing
 * deputy) never do. Dashboard row and triggers are projections and
 * contracts only — sending stays with the centralized notifications
 * unit, assignment with the allocation doors of this carrier. */
export function assessInitiationResourcePlan(
  plan: InitiationResourcePlan,
  settings?: Partial<InitiationResourceSettings>,
  qualification?: Partial<QualificationSettings>,
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  const cfg = effectiveInitiationResourceSettings({ ...INITIATION_RESOURCE_SETTINGS_DEFAULTS, ...(settings ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_resource_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (!plan.team_lead_id) problems.push('team_lead_required');
    if (!plan.roles.length) problems.push('roles_required');
    if (!plan.roles.some((r) => r.critical)) problems.push('critical_roles_required');
    if (!plan.next_competence_review_date) problems.push('next_competence_review_date_required');
  }
  let unfilledCritical = 0;
  for (const r of plan.roles) {
    if (!r.role_owner_id) problems.push(`role_owner_required:${r.ref}`);
    if (!(r.fte > 0)) problems.push(`role_fte_required:${r.ref}`);
    if (!r.start_date || !r.end_date || r.end_date < r.start_date) problems.push(`role_dates_invalid:${r.ref}`);
    if (!r.critical) continue;
    if (!r.skill_code) problems.push(`critical_skill_required:${r.ref}`);
    if (!r.deputy_id) warnings.push(`critical_role_without_deputy:${r.ref}`);
    if (!r.holder_id) {
      unfilledCritical += 1;
      if (cfg.require_critical_role_holder) {
        if (!r.fill_action?.owner_id || !r.fill_action?.due_date) {
          problems.push(`critical_role_unfilled:${r.ref}`);
        } else {
          warnings.push(`critical_role_fill_action_due:${r.ref}:${r.fill_action.due_date}`);
        }
      }
      continue;
    }
    if (cfg.require_competence_evidence && r.skill_code && r.start_date && r.end_date) {
      const verdict = qualificationEligibility({
        skill_code: r.skill_code,
        competencies: r.holder_competencies,
        start_date: r.start_date,
        end_date: r.end_date,
        settings: (() => { const q = effectiveQualificationSettings(qualification);
          return { ...q, qualification_mode: q.qualification_mode === 'off' ? 'block' as const : q.qualification_mode,
            qualification_guard_enabled: true,
            critical_skill_codes: [...new Set([...q.critical_skill_codes, r.skill_code.toLowerCase()])] }; })(),
      });
      if (verdict.blocked) problems.push(`holder_not_competent:${r.ref}:${verdict.status}`);
      else if (verdict.warning) warnings.push(`holder_competence_warning:${r.ref}:${verdict.status}:${verdict.valid_until ?? ''}`);
    }
  }
  const ready = problems.length === 0;
  const base = `initiation-resource:${plan.initiation_card_ref}`;
  const triggers: InitiationTrigger[] = [{
    kind: ready ? 'initiation_resource_plan_ready' : 'initiation_resource_plan_blocked',
    dedupe_key: `${base}:${ready ? 'ready' : 'blocked'}:${problems.join(',')}`,
    audit_event: ready ? 'pmo.allocation.initiation.plan_ready' : 'pmo.allocation.initiation.plan_blocked',
    notify: cfg.notify_on_blocked && !ready,
  }];
  if (plan.next_competence_review_date) {
    triggers.push({
      kind: 'initiation_competence_review_due',
      dedupe_key: `${base}:competence-review:${plan.next_competence_review_date}`,
      audit_event: 'pmo.allocation.initiation.competence_review_due',
      notify: true,
    });
  }
  for (const r of plan.roles.filter((x) => x.critical && !x.holder_id && x.fill_action?.due_date)) {
    triggers.push({
      kind: 'initiation_critical_role_fill_due',
      dedupe_key: `${base}:fill:${r.ref}:${r.fill_action?.due_date}`,
      audit_event: 'pmo.allocation.initiation.critical_role_fill_due',
      notify: true,
    });
  }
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
      roles: plan.roles.length,
      critical_roles: plan.roles.filter((r) => r.critical).length,
      unfilled_critical_roles: unfilledCritical,
      total_fte: Math.round(plan.roles.reduce((s, r) => s + (r.fte > 0 ? r.fte : 0), 0) * 100) / 100,
      plan_owner_id: plan.plan_owner_id,
      next_competence_review_date: plan.next_competence_review_date,
      blockers: problems,
    },
    triggers,
  };
}

/* --- Governed AI draft: plan or team/competence record --------------- */
type InitiationResourceDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationResourceAiDraft {
  status: InitiationResourceDraftStatus;
  official: false; // a draft is never the official record or a commitment
  target_place: string; // where approval would write, e.g. pmo.allocation.initiation_plan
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

export function buildInitiationResourceAiDraft(input: {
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
  settings?: Partial<InitiationResourceSettings>;
}): InitiationResourceAiDraft {
  const cfg = effectiveInitiationResourceSettings({ ...INITIATION_RESOURCE_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  if (!cfg.ai_draft_enabled) throw new Error('ai_draft_disabled: an admin enables initiation resource AI drafts first');
  if (!input.target_place?.trim() || !input.target_ref?.trim()) throw new Error('draft_target_required');
  if (!input.initiation_card_ref?.trim() || !input.project_ref?.trim()) throw new Error('draft_relation_required');
  const diff = Object.keys(input.proposed)
    .filter((f) => JSON.stringify(input.current[f] ?? null) !== JSON.stringify(input.proposed[f] ?? null))
    .sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
    .map((field) => {
      const source = input.sources[field];
      if (!source?.trim()) throw new Error(`draft_source_required:${field}`);
      return { field, before: input.current[field] ?? null, after: input.proposed[field], source };
    });
  if (!diff.length) throw new Error('draft_empty: proposed values change nothing');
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
    idempotency_key: `initiation-resource-draft:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}`,
    audit_event: 'pmo.allocation.initiation.ai_draft_created',
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject/undo with current-permission re-check. AI
 * actors may only propose; approval needs the approve permission and a
 * human who is not the proposer. No official use, request/commit
 * commitment or sending before that. */
export function transitionInitiationResourceAiDraft(
  draft: InitiationResourceAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationResourceAiDraft & { revert_patch?: Record<string, unknown> } {
  const need = action === 'approve' || action === 'undo'
    ? INITIATION_RESOURCE_PERMISSIONS.approve
    : INITIATION_RESOURCE_PERMISSIONS.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    return { ...draft, status: 'in_review', audit_event: 'pmo.allocation.initiation.ai_draft_in_review' };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (currentVersion !== undefined && currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: 'pmo.allocation.initiation.ai_draft_approved' };
  }
  if (action === 'reject') {
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: 'pmo.allocation.initiation.ai_draft_rejected' };
  }
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: 'pmo.allocation.initiation.ai_draft_undone', revert_patch };
}

/** Gate for every official/commitment/send use of a drafted plan/record. */
export function assertInitiationResourceDraftApproved(draft: InitiationResourceAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — no official record, commitment or sending before approval`);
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
export type InitiationResourceRole =
  | 'users_admin' | 'steering_board' | 'executive_sponsor' | 'pmo_controlling'
  | 'project_manager' | 'senior_user' | 'senior_supplier' | 'assurance'
  | 'engineer' | 'quality' | 'finance' | 'acceptance' | 'operations'
  | 'contractor' | 'team_member';
export type InitiationResourceAction =
  | 'manage_users' | 'approve_initiation' | 'set_tolerance' | 'exceed_tolerance'
  | 'accept_benefits' | 'accept_deliverable' | 'assure' | 'assign_work_package'
  | 'commit_resource' | 'approve_quality' | 'close_ncr' | 'release_finance'
  | 'accept_operations' | 'deliver_work' | 'override_decision'
  | 'review_draft' | 'approve_draft' | 'waive_qualification';
export const INITIATION_RESOURCE_ROLE_MATRIX: Record<InitiationResourceRole,
  { governance_rank: number; responsibilities: string[]; may: InitiationResourceAction[]; may_not: string[] }> = {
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
export function initiationResourceAuthority(input: {
  role: InitiationResourceRole; action: InitiationResourceAction;
  within_stage_tolerance?: boolean; actor_id?: string | null;
  owner_id?: string | null; proposer_id?: string | null;
}): { allowed: boolean; escalate_to: InitiationResourceRole | null; reason: string } {
  const no = (escalate_to: InitiationResourceRole | null, reason: string) => ({ allowed: false, escalate_to, reason });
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
  const cell = INITIATION_RESOURCE_ROLE_MATRIX[input.role];
  if (!cell) return no(null, `unknown role:${String(input.role)}`);
  if (cell.may.includes(input.action)) return yes(`${input.role} may ${input.action}`);
  const owner: Partial<Record<InitiationResourceAction, InitiationResourceRole>> = {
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
export function assessInitiationResourceRoleHolders(
  holders: Partial<Record<InitiationResourceRole, string | null>>,
): { ready: boolean; problems: string[]; warnings: string[] } {
  const required: InitiationResourceRole[] = ['executive_sponsor', 'pmo_controlling', 'project_manager',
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

/* --- Competence gap report (PMI-07 / INIT-05) ------------------------- */
/** Rows are live verdicts (one per person and critical skill, computed by
 * qualification.rules from the Competencies register); this only counts
 * them and names one deduped trigger per gap or expiring qualification. */
export function competenceGapReport(rows: {
  person_id: string | null; person_name: string | null; skill_code: string;
  status: string; valid_until: string | null; critical: boolean;
  level?: string | null; min_level?: string | null; waiver_until?: string | null;
}[]): { total: number; eligible: number; waived: number; gaps: typeof rows; expiring_soon: typeof rows;
  by_skill: Record<string, { total: number; gaps: number; expiring_soon: number }>; triggers: InitiationTrigger[] } {
  const gapStatuses = ['expired', 'missing', 'below_min_level', 'certificate_missing',
    'evidence_missing', 'expiry_missing', 'proof_missing', 'proof_no_expiry'];
  const gaps = rows.filter((r) => gapStatuses.includes(r.status));
  const expiring = rows.filter((r) => r.status === 'expiring_soon');
  const waived = rows.filter((r) => ['waived', 'exempt'].includes(r.status));
  const by_skill: Record<string, { total: number; gaps: number; expiring_soon: number }> = {};
  for (const r of rows) {
    const bucket = (by_skill[r.skill_code] ??= { total: 0, gaps: 0, expiring_soon: 0 });
    bucket.total += 1;
    if (gaps.includes(r)) bucket.gaps += 1;
    if (expiring.includes(r)) bucket.expiring_soon += 1;
  }
  const seen = new Set<string>();
  const triggers: InitiationTrigger[] = [];
  for (const t of [
    ...gaps.filter((r) => r.critical).map((r) => ({ kind: 'critical_competence_gap',
      dedupe_key: `competence-gap:${r.person_id ?? r.person_name}:${r.skill_code}:${r.status}`,
      audit_event: 'pmo.allocation.initiation.competence_gap', notify: true })),
    ...expiring.map((r) => ({ kind: 'competence_expiring_soon',
      dedupe_key: `competence-expiry:${r.person_id ?? r.person_name}:${r.skill_code}:${r.valid_until}`,
      audit_event: 'pmo.allocation.initiation.competence_expiring', notify: true })),
    ...waived.map((r) => ({ kind: 'competence_waiver_expiring',
      dedupe_key: `competence-waiver:${r.person_id ?? r.person_name}:${r.skill_code}:${r.waiver_until ?? r.valid_until}`,
      audit_event: 'pmo.allocation.initiation.competence_waiver', notify: true })),
  ]) {
    if (seen.has(t.dedupe_key)) continue;
    seen.add(t.dedupe_key);
    triggers.push(t);
  }
  return { total: rows.length, eligible: rows.length - gaps.length, waived: waived.length, gaps,
    expiring_soon: expiring, by_skill, triggers };
}
