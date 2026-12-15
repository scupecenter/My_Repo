/**
 * Project-initiation Quality/Acceptance plan (Ahmed, 2026-12-14): the
 * initiation slice of this carrier. The Quality register chain
 * (failed QC/ITP -> NCR -> CAPA -> independent effectiveness
 * verification, conditional pass, blocking NCRs) already lives here in
 * quality-capa.rules and the registers doors; this module adds only
 * what initiation needs and nothing parallel: whether the
 * Quality/Acceptance plan on the initiation card is complete enough to
 * approve (measurable acceptance criteria with owners and evidence, QC
 * checkpoints, the NCR/CAPA path and its effectiveness verification
 * named before work starts), how it projects to PMO/Dashboard and PLC
 * gates, which automation triggers it emits, and the governed AI-draft
 * lifecycle for drafting the plan or a quality/acceptance record. SLA,
 * severity and independence verdicts come from quality-capa.rules —
 * one calculator, no second CAPA engine. An AI draft is never
 * official, never an acceptance commitment and never sent before a
 * permitted human approves it; a draft never closes an NCR.
 */
import {
  capaDueDate,
  qualityCapaSettings,
  severityOpensNcr,
  type QualityCapaSettings,
} from './quality-capa.rules';

export const INITIATION_QUALITY_PERMISSIONS = {
  view: 'quality.initiation.view',
  edit: 'quality.initiation.edit',
  review: 'quality.initiation.review',
  approve: 'quality.initiation.approve',
  settings: 'admin.settings',
} as const;

export interface InitiationQualitySettings {
  enabled: boolean;
  plan_required: boolean;
  min_acceptance_criteria: number;
  min_qc_checkpoints: number;
  require_measurable_criteria: boolean;
  require_independent_effectiveness_reviewer: boolean;
  ai_draft_enabled: boolean;
  notify_on_blocked: boolean;
}
const INITIATION_QUALITY_SETTINGS_DEFAULTS: InitiationQualitySettings = {
  enabled: true,
  plan_required: true,
  min_acceptance_criteria: 1,
  min_qc_checkpoints: 1,
  require_measurable_criteria: true,
  require_independent_effectiveness_reviewer: true,
  ai_draft_enabled: false,
  notify_on_blocked: true,
};
/** Unknown or wrongly-typed keys refuse; empty list = valid patch. */
export function validateInitiationQualitySettings(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['settings_object_required'];
  const bad: string[] = [];
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (!(k in INITIATION_QUALITY_SETTINGS_DEFAULTS)) bad.push(k);
    else if (typeof v !== typeof INITIATION_QUALITY_SETTINGS_DEFAULTS[k as keyof InitiationQualitySettings]) bad.push(k);
  }
  return bad;
}
export function effectiveInitiationQualitySettings(stored: unknown): InitiationQualitySettings {
  const out = { ...INITIATION_QUALITY_SETTINGS_DEFAULTS };
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    for (const k of Object.keys(out) as (keyof InitiationQualitySettings)[]) {
      const v = (stored as Record<string, unknown>)[k];
      if (typeof v === typeof out[k]) (out as Record<string, unknown>)[k] = v;
    }
  }
  out.min_acceptance_criteria = Math.min(200, Math.max(0, Math.trunc(out.min_acceptance_criteria)));
  out.min_qc_checkpoints = Math.min(200, Math.max(0, Math.trunc(out.min_qc_checkpoints)));
  return out;
}

interface InitiationAcceptanceCriterion {
  ref: string;
  statement: string;
  /** Measurable target, e.g. "VSWR <= 1.5 on 100% of feeders". */
  measure: string | null;
  owner_id: string | null;
  evidence_required: string | null;
  gate_ref: string | null;
  requirement_ref: string | null;
}
interface InitiationQcCheckpoint {
  ref: string;
  title: string;
  record_type: 'qc' | 'itp' | 'snag';
  owner_id: string | null;
  stage_ref: string | null;
  hold_point: boolean;
}
export interface InitiationQualityPlan {
  project_ref: string;
  initiation_card_ref: string;
  plc_stage_ref: string | null;
  plc_gate_ref: string | null;
  plan_owner_id: string | null;
  acceptance_owner_id: string | null;
  /** Who verifies CAPA effectiveness; must differ from plan/acceptance
   * owners when independence is required (quality-capa rule). */
  effectiveness_reviewer_id: string | null;
  criteria: InitiationAcceptanceCriterion[];
  checkpoints: InitiationQcCheckpoint[];
  /** Severities the plan declares as NCR-opening; checked against the
   * stored quality_capa settings, never a second severity table. */
  declared_ncr_severities: string[];
}

export interface InitiationTrigger {
  kind: string;
  dedupe_key: string;
  audit_event: string;
  notify: boolean;
}

/** Completeness verdict for the initiation Quality/Acceptance plan.
 * Problems block initiation approval; warnings never do. The dashboard
 * row and triggers are projections/contracts only — NCR raising, CAPA
 * closure and sending stay with the existing register and notification
 * doors. */
export function assessInitiationQualityPlan(
  plan: InitiationQualityPlan,
  settings?: Partial<InitiationQualitySettings>,
  capa?: Partial<QualityCapaSettings>,
  todayIso = '2026-12-14',
): { ready: boolean; problems: string[]; warnings: string[]; dashboard_row: Record<string, unknown>; triggers: InitiationTrigger[] } {
  const cfg = effectiveInitiationQualitySettings({ ...INITIATION_QUALITY_SETTINGS_DEFAULTS, ...(settings ?? {}) });
  const capaCfg = qualityCapaSettings({ ...qualityCapaSettings(undefined), ...(capa ?? {}) });
  const problems: string[] = [];
  const warnings: string[] = [];
  if (!cfg.enabled) problems.push('initiation_quality_disabled');
  if (!plan.project_ref?.trim()) problems.push('project_ref_required');
  if (!plan.initiation_card_ref?.trim()) problems.push('initiation_card_ref_required');
  if (cfg.plan_required) {
    if (!plan.plan_owner_id) problems.push('plan_owner_required');
    if (!plan.acceptance_owner_id) problems.push('acceptance_owner_required');
    if (plan.criteria.length < cfg.min_acceptance_criteria) {
      problems.push(`acceptance_criteria_below_minimum:${cfg.min_acceptance_criteria}`);
    }
    if (plan.checkpoints.length < cfg.min_qc_checkpoints) {
      problems.push(`qc_checkpoints_below_minimum:${cfg.min_qc_checkpoints}`);
    }
    if (!plan.declared_ncr_severities.length) problems.push('ncr_path_required');
  }
  for (const c of plan.criteria) {
    if (!c.owner_id) problems.push(`criterion_owner_required:${c.ref}`);
    if (!c.evidence_required) problems.push(`criterion_evidence_required:${c.ref}`);
    if (cfg.require_measurable_criteria && !c.measure?.trim()) problems.push(`criterion_measure_required:${c.ref}`);
    if (!c.requirement_ref) warnings.push(`criterion_without_requirement_trace:${c.ref}`);
    if (!c.gate_ref) warnings.push(`criterion_without_gate:${c.ref}`);
  }
  for (const q of plan.checkpoints) {
    if (!q.owner_id) problems.push(`checkpoint_owner_required:${q.ref}`);
  }
  if (!plan.checkpoints.some((q) => q.hold_point)) warnings.push('no_hold_point_checkpoint');
  for (const sev of plan.declared_ncr_severities) {
    if (!severityOpensNcr(capaCfg, sev)) {
      problems.push(`declared_severity_does_not_open_ncr:${sev}`);
    }
  }
  if (cfg.require_independent_effectiveness_reviewer || capaCfg.independent_reviewer) {
    if (!plan.effectiveness_reviewer_id) problems.push('effectiveness_reviewer_required');
    else if (
      plan.effectiveness_reviewer_id === plan.plan_owner_id ||
      plan.effectiveness_reviewer_id === plan.acceptance_owner_id
    ) problems.push('effectiveness_reviewer_not_independent');
  }
  const ready = problems.length === 0;
  const base = `initiation-quality:${plan.initiation_card_ref}`;
  const triggers: InitiationTrigger[] = [{
    kind: ready ? 'initiation_quality_plan_ready' : 'initiation_quality_plan_blocked',
    dedupe_key: `${base}:${ready ? 'ready' : 'blocked'}:${problems.join(',')}`,
    audit_event: ready ? 'quality.initiation.plan_ready' : 'quality.initiation.plan_blocked',
    notify: cfg.notify_on_blocked && !ready,
  }];
  for (const sev of plan.declared_ncr_severities.filter((s) => severityOpensNcr(capaCfg, s))) {
    triggers.push({
      kind: 'initiation_ncr_sla_declared',
      dedupe_key: `${base}:ncr-sla:${sev}:${capaDueDate(capaCfg, sev, todayIso)}`,
      audit_event: 'quality.initiation.ncr_sla_declared',
      notify: false,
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
      acceptance_criteria: plan.criteria.length,
      qc_checkpoints: plan.checkpoints.length,
      hold_points: plan.checkpoints.filter((q) => q.hold_point).length,
      declared_ncr_severities: plan.declared_ncr_severities,
      critical_blocks_acceptance: capaCfg.critical_blocks_acceptance,
      plan_owner_id: plan.plan_owner_id,
      acceptance_owner_id: plan.acceptance_owner_id,
      blockers: problems,
    },
    triggers,
  };
}

/* --- Governed AI draft: plan or quality/acceptance record ------------ */
type InitiationQualityDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
export interface InitiationQualityAiDraft {
  status: InitiationQualityDraftStatus;
  official: false; // a draft is never the official record or acceptance
  target_place: string; // where approval would write, e.g. quality.initiation_plan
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

export function buildInitiationQualityAiDraft(input: {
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
  settings?: Partial<InitiationQualitySettings>;
}): InitiationQualityAiDraft {
  const cfg = effectiveInitiationQualitySettings({ ...INITIATION_QUALITY_SETTINGS_DEFAULTS, ...(input.settings ?? {}) });
  if (!cfg.ai_draft_enabled) throw new Error('ai_draft_disabled: an admin enables initiation quality AI drafts first');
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
    idempotency_key: `initiation-quality-draft:${input.initiation_card_ref}:${input.target_ref}:v${input.base_version}`,
    audit_event: 'quality.initiation.ai_draft_created',
    proposed_by: input.proposed_by,
    reviewed_by: null,
    approved_by: null,
  };
}

/** Review/approve/reject/undo with current-permission re-check. AI
 * actors may only propose; approval needs the approve permission and a
 * human who is not the proposer. No official use, acceptance
 * commitment, NCR closure or sending before that. */
export function transitionInitiationQualityAiDraft(
  draft: InitiationQualityAiDraft,
  action: 'submit_review' | 'approve' | 'reject' | 'undo',
  actor: { id: string; kind: 'human' | 'ai'; permissions: readonly string[] },
  currentVersion?: number,
): InitiationQualityAiDraft & { revert_patch?: Record<string, unknown> } {
  const need = action === 'approve' || action === 'undo'
    ? INITIATION_QUALITY_PERMISSIONS.approve
    : INITIATION_QUALITY_PERMISSIONS.review;
  if (actor.kind === 'ai') throw new Error('ai_cannot_decide: AI drafts, a permitted human decides');
  if (!actor.permissions.includes(need)) throw new Error(`missing_current_permission:${need}`);
  if (action === 'submit_review') {
    if (draft.status !== 'draft') throw new Error(`draft_not_submittable:${draft.status}`);
    return { ...draft, status: 'in_review', audit_event: 'quality.initiation.ai_draft_in_review' };
  }
  if (action === 'approve') {
    if (draft.status !== 'in_review') throw new Error(`draft_not_approvable:${draft.status}`);
    if (actor.id === draft.proposed_by) throw new Error('approver_must_differ_from_proposer');
    if (currentVersion !== undefined && currentVersion !== draft.base_version) {
      throw new Error('draft_stale: the record changed since the draft; re-draft on the current version');
    }
    if (!draft.owner_id) throw new Error('draft_owner_required');
    return { ...draft, status: 'approved', reviewed_by: actor.id, approved_by: actor.id, audit_event: 'quality.initiation.ai_draft_approved' };
  }
  if (action === 'reject') {
    if (draft.status !== 'in_review' && draft.status !== 'draft') throw new Error(`draft_not_rejectable:${draft.status}`);
    return { ...draft, status: 'rejected', reviewed_by: actor.id, audit_event: 'quality.initiation.ai_draft_rejected' };
  }
  if (draft.status !== 'approved') throw new Error(`draft_not_undoable:${draft.status}`);
  const revert_patch: Record<string, unknown> = {};
  for (const d of draft.diff) revert_patch[d.field] = d.before;
  return { ...draft, status: 'undone', audit_event: 'quality.initiation.ai_draft_undone', revert_patch };
}

/** Gate for every official/acceptance/send use of a drafted plan/record. */
export function assertInitiationQualityDraftApproved(draft: InitiationQualityAiDraft): void {
  if (draft.status !== 'approved') {
    throw new Error(`draft_not_approved:${draft.status} — no official record, acceptance or sending before approval`);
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
export type InitiationQualityRole =
  | 'users_admin' | 'steering_board' | 'executive_sponsor' | 'pmo_controlling'
  | 'project_manager' | 'senior_user' | 'senior_supplier' | 'assurance'
  | 'engineer' | 'quality' | 'finance' | 'acceptance' | 'operations'
  | 'contractor' | 'team_member';
export type InitiationQualityAction =
  | 'manage_users' | 'approve_initiation' | 'set_tolerance' | 'exceed_tolerance'
  | 'accept_benefits' | 'accept_deliverable' | 'assure' | 'assign_work_package'
  | 'commit_resource' | 'approve_quality' | 'close_ncr' | 'release_finance'
  | 'accept_operations' | 'deliver_work' | 'override_decision'
  | 'review_draft' | 'approve_draft' | 'waive_qualification';
export const INITIATION_QUALITY_ROLE_MATRIX: Record<InitiationQualityRole,
  { governance_rank: number; responsibilities: string[]; may: InitiationQualityAction[]; may_not: string[] }> = {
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
export function initiationQualityAuthority(input: {
  role: InitiationQualityRole; action: InitiationQualityAction;
  within_stage_tolerance?: boolean; actor_id?: string | null;
  owner_id?: string | null; proposer_id?: string | null;
}): { allowed: boolean; escalate_to: InitiationQualityRole | null; reason: string } {
  const no = (escalate_to: InitiationQualityRole | null, reason: string) => ({ allowed: false, escalate_to, reason });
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
  const cell = INITIATION_QUALITY_ROLE_MATRIX[input.role];
  if (!cell) return no(null, `unknown role:${String(input.role)}`);
  if (cell.may.includes(input.action)) return yes(`${input.role} may ${input.action}`);
  const owner: Partial<Record<InitiationQualityAction, InitiationQualityRole>> = {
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
export function assessInitiationQualityRoleHolders(
  holders: Partial<Record<InitiationQualityRole, string | null>>,
): { ready: boolean; problems: string[]; warnings: string[] } {
  const required: InitiationQualityRole[] = ['executive_sponsor', 'pmo_controlling', 'project_manager',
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

/* --- NCR report, recurrence and overdue escalation (PMI-02) ---------- */
export interface NcrReportRow {
  code: string; severity: string; status: string; state: string;
  due_date: string | null; raised_date: string | null;
  linked_record: string | null; site_code: string | null; contractor: string | null;
}
export function ncrEscalationReport(rows: NcrReportRow[], todayIso: string,
  settings?: { overdue_escalation_days?: number; recurrence_escalation_count?: number }): {
  open: NcrReportRow[]; overdue: NcrReportRow[]; escalations: { code: string; reason: string; escalate_to: string }[];
  repeat_groups: { key: string; count: number; codes: string[] }[];
  by_severity: Record<string, number>; by_site: Record<string, number>; by_contractor: Record<string, number>;
  triggers: InitiationTrigger[] } {
  const open = rows.filter((r) => r.state !== 'voided' && !['closed', 'verified'].includes(r.status.trim().toLowerCase()));
  const overdue = open.filter((r) => r.due_date && r.due_date < todayIso);
  const escDays = settings?.overdue_escalation_days ?? 7;
  const recCount = settings?.recurrence_escalation_count ?? 3;
  const escalations: { code: string; reason: string; escalate_to: string }[] = [];
  for (const r of overdue) {
    const days = Math.floor((Date.parse(todayIso) - Date.parse(r.due_date as string)) / 86400000);
    if (days >= escDays) escalations.push({ code: r.code, reason: `capa_overdue_${days}d`, escalate_to: 'quality' });
    if (r.severity.trim().toLowerCase() === 'critical') {
      escalations.push({ code: r.code, reason: 'critical_ncr_overdue_blocks_acceptance', escalate_to: 'steering_board' });
    }
  }
  const groups = new Map<string, string[]>();
  for (const r of rows.filter((x) => x.state !== 'voided')) {
    const key = `${r.site_code ?? ''}:${r.contractor ?? ''}:${r.severity.trim().toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), r.code]);
  }
  const repeat_groups = [...groups.entries()].filter(([, c]) => c.length >= recCount)
    .map(([key, codes]) => ({ key, count: codes.length, codes }));
  for (const g of repeat_groups) {
    escalations.push({ code: g.codes[g.codes.length - 1] as string,
      reason: `recurrence_${g.count}_raise_severity_and_capa`, escalate_to: 'senior_supplier' });
  }
  const count = (f: (r: NcrReportRow) => string | null) => {
    const out: Record<string, number> = {};
    for (const r of open) { const k = f(r) ?? 'unknown'; out[k] = (out[k] ?? 0) + 1; }
    return out;
  };
  return { open, overdue, escalations, repeat_groups,
    by_severity: count((r) => r.severity), by_site: count((r) => r.site_code),
    by_contractor: count((r) => r.contractor),
    triggers: escalations.map((e) => ({ kind: 'ncr_escalation',
      dedupe_key: `ncr-escalation:${e.code}:${e.reason}`,
      audit_event: 'quality.initiation.ncr_escalated', notify: true })) };
}
/** Acceptance gate (INIT-05): criteria/evidence present, no blocking
 * critical NCR, no open conditional-pass condition. Senior User /
 * independent Acceptance decide; AI and PMO never accept. */
export function initiationAcceptanceGate(input: {
  criteria: { ref: string; measure: string | null; evidence_ref: string | null }[];
  blocking_ncr_codes: string[]; open_condition_keys: string[];
}): { may_accept: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!input.criteria.length) problems.push('acceptance_criteria_required');
  for (const c of input.criteria) {
    if (!c.measure?.trim()) problems.push(`criterion_measure_required:${c.ref}`);
    if (!c.evidence_ref?.trim()) problems.push(`criterion_evidence_required:${c.ref}`);
  }
  for (const code of input.blocking_ncr_codes) problems.push(`critical_ncr_blocks_acceptance:${code}`);
  for (const k of input.open_condition_keys) problems.push(`conditional_pass_condition_open:${k}`);
  return { may_accept: problems.length === 0, problems };
}
