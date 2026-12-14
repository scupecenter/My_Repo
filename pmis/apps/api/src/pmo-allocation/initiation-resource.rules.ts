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
  qualificationEligibility,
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
export const INITIATION_RESOURCE_SETTINGS_DEFAULTS: InitiationResourceSettings = {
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

export interface InitiationRole {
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
        settings: {
          qualification_guard_enabled: true,
          critical_skill_codes: [r.skill_code],
          ...(qualification ?? {}),
        },
      });
      if (!verdict.eligible) problems.push(`holder_not_competent:${r.ref}:${verdict.status}`);
      else if (verdict.status === 'expiring_soon') warnings.push(`competence_expiring_soon:${r.ref}:${verdict.valid_until}`);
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
export type InitiationResourceDraftStatus = 'draft' | 'in_review' | 'approved' | 'rejected' | 'undone';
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
    .sort()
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
